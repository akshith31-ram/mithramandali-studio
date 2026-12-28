from __future__ import annotations

import httpx
from sqlalchemy.orm import Session

from app.config import load_app_settings
from app.models.audio_timeline import AudioMarker
from app.models.planning import Beat
from app.models.project import Project
from app.models.screenplay import Scene
from app.models.story import Character, StoryFoundation
from app.models.visual_prod import Shot


SYSTEM_PROMPT = (
    "You are an optional creative filmmaking assistant inside MITHRAMANDALI STUDIO. "
    "Strictly follow these creative safety rules:\n"
    "1. Never invent missing project facts; clearly cite only the provided Project Facts.\n"
    "2. Separate 'Verified Project Facts' from 'Optional Creative Suggestions'.\n"
    "3. Present multiple creative options concisely when useful.\n"
    "4. Respect English, Tenglish (Telugu in Roman script), and Telugu dialogue style without forcing translation.\n"
    "5. Never tell the user their approved draft is overwritten—all suggestions remain optional."
)


def gather_project_context(db: Session, project_id: str) -> tuple[str, str]:
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        return "Project not found.", "None"

    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    chars = db.query(Character).filter(Character.project_id == project_id).limit(12).all()
    beats = db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order).limit(15).all()
    scenes = db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.scene_number).limit(15).all()
    markers = db.query(AudioMarker).filter(AudioMarker.project_id == project_id).order_by(AudioMarker.timestamp_ms).limit(15).all()
    shots = db.query(Shot).filter(Shot.project_id == project_id).order_by(Shot.sort_order).limit(15).all()

    facts_summary = []
    lines = [
        f"Project: {project.title} ({project.project_type}, {project.language}, Genre: {project.genre or 'Unspecified'})",
    ]
    if foundation:
        if foundation.logline:
            lines.append(f"Logline: {foundation.logline}")
            facts_summary.append("Story logline")
        if foundation.theme:
            lines.append(f"Theme: {foundation.theme}")
            facts_summary.append("Story theme")
        if foundation.central_conflict:
            lines.append(f"Central Conflict: {foundation.central_conflict}")
    if chars:
        facts_summary.append(f"{len(chars)} characters")
        lines.append("Characters: " + "; ".join(f"{c.name} ({c.role} — {c.motivation[:80]})" for c in chars))
    if beats:
        facts_summary.append(f"{len(beats)} beat cards")
        lines.append("Beats: " + "; ".join(f"{b.title} [{b.emotional_tone or b.status}]" for b in beats))
    if scenes:
        facts_summary.append(f"{len(scenes)} screenplay scenes")
        lines.append("Scenes: " + "; ".join(f"Sc {s.scene_number}: {s.slugline}" for s in scenes))
    if markers:
        facts_summary.append(f"{len(markers)} audio markers")
        lines.append("Audio Markers: " + "; ".join(f"{m.timestamp_ms}ms {m.title} ({m.category})" for m in markers))
    if shots:
        facts_summary.append(f"{len(shots)} shots")
        lines.append("Shots: " + "; ".join(f"{sh.shot_number} {sh.shot_size} - {sh.title}" for sh in shots))

    try:
        from app.services.google_workspace.sync_service import build_ai_workspace_links_context

        gw_ctx = build_ai_workspace_links_context(db, project_id)
        if gw_ctx:
            lines.append("Linked Google Workspace Resources:\n" + gw_ctx)
            facts_summary.append("Linked Google Workspace IDs")
    except Exception:
        pass

    return "\n".join(lines), ", ".join(facts_summary) or "Project title & basic metadata only"


async def generate_ai_suggestion(
    *,
    feature_area: str,
    user_prompt: str,
    project_context: str,
    original_excerpt: str = "",
) -> tuple[str, str, str]:
    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none") if ai_cfg.get("enabled") else "none"

    full_prompt = (
        f"Feature Area: {feature_area}\n\n"
        f"=== VERIFIED PROJECT FACTS ===\n{project_context}\n\n"
        + (f"=== SELECTED EXCERPT ===\n{original_excerpt}\n\n" if original_excerpt else "")
        + f"=== FILMMAKER REQUEST ===\n{user_prompt}"
    )

    if provider == "none":
        return (
            "none",
            "offline",
            "AI provider is currently disabled or unconfigured (local-first offline mode).\n\n"
            "To enable optional AI suggestions:\n"
            "1. Open Settings -> AI Provider Configuration.\n"
            "2. Choose Gemini API, OpenAI-compatible API, or a local Ollama model.\n"
            "3. Save your configuration and re-run this prompt.\n\n"
            f"Verified facts inspected for '{feature_area}':\n{project_context}",
        )

    if provider == "gemini":
        key = (ai_cfg.get("gemini_api_key") or "").strip()
        model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
        if not key:
            raise ValueError("Gemini API key is missing in Settings.")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
        payload = {
            "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
            "contents": [{"role": "user", "parts": [{"text": full_prompt}]}],
        }
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            return ("gemini", model, text)

    if provider == "openai_compatible":
        base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
        key = (ai_cfg.get("openai_api_key") or "").strip()
        model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
        if not key:
            raise ValueError("API key is missing for OpenAI-compatible provider in Settings.")
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                f"{base}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": full_prompt},
                    ],
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Provider error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            text = data["choices"][0]["message"]["content"]
            return ("openai_compatible", model, text)

    if provider == "ollama":
        base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
        model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{base}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": full_prompt},
                    ],
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Ollama error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            text = data.get("message", {}).get("content", "")
            return ("ollama", model, text)

    raise ValueError(f"Unknown AI provider '{provider}'.")


async def plan_workspace_tool_calls(
    *,
    instruction: str,
    project_context: str = "",
    auto_execute_reads: bool = True,
) -> dict:
    """Uses configured LLM function-calling (Gemini / OpenAI) to resolve linked resources & run safe reads or queue write confirmations."""
    from app.services.google_workspace.tools import (
        check_confirmation_needed,
        execute_workspace_tool,
        gemini_function_declarations,
        is_write_or_destructive,
        openai_tool_definitions,
    )
    from app.services.google_workspace.types import err_result, ok_result

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none")

    if provider == "none":
        return err_result(
            "AI Provider is currently set to None (Offline Mode). Configure Gemini or OpenAI in Settings -> AI Integration, or run Workspace tools manually."
        )

    prompt = (
        f"USER INSTRUCTION:\n{instruction.strip()}\n\n"
        f"STUDIO PROJECT CONTEXT (Use these exact linked Google IDs when present):\n{project_context or 'None selected'}\n\n"
        "Resolve the user's request to the linked Google Doc/Sheet/Folder/Tasks List IDs above whenever relevant. "
        "Only ask for an ID or search if no linked resource exists."
    )

    proposed_calls: list[dict] = []
    assistant_message = ""

    async def _package_call(name: str, args: dict) -> dict:
        needs_confirm, reason = check_confirmation_needed(name, args)
        write_action = is_write_or_destructive(name)
        item = {
            "tool_name": name,
            "arguments": args,
            "is_write_action": write_action,
            "requires_confirmation": needs_confirm or write_action,
            "confirmation_reason": reason or (f"Modifies Google Workspace resource via {name}." if write_action else ""),
            "executed": False,
            "result": None,
        }
        if auto_execute_reads and not write_action and not needs_confirm:
            exec_res = await execute_workspace_tool(name, args, confirmed=False)
            item["executed"] = True
            item["result"] = exec_res
        return item

    if provider == "gemini":
        key = (ai_cfg.get("gemini_api_key") or "").strip()
        model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
        if not key:
            return err_result("Gemini API key is missing in Settings.")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                url,
                params={"key": key},
                json={
                    "systemInstruction": {
                        "parts": [
                            {
                                "text": "You plan Google Workspace tool actions for a filmmaker in MITHRAMANDALI STUDIO. Always reuse linked spreadsheet_id, document_id, folder_id, and tasklist_id from context when present."
                            }
                        ]
                    },
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "tools": [{"functionDeclarations": gemini_function_declarations()}],
                },
            )
            if resp.status_code >= 400:
                return err_result(f"Gemini tool planning failed ({resp.status_code}): {resp.text[:300]}", retryable=resp.status_code >= 500)
            data = resp.json()
            parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            for p in parts:
                if "functionCall" in p:
                    fc = p["functionCall"]
                    name = fc.get("name", "")
                    args = fc.get("args") or {}
                    proposed_calls.append(await _package_call(name, args))
                elif "text" in p:
                    assistant_message += p["text"]
        return ok_result({"provider": "gemini", "model": model, "assistant_message": assistant_message, "tool_calls": proposed_calls})

    if provider == "openai_compatible":
        base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
        key = (ai_cfg.get("openai_api_key") or "").strip()
        model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
        if not key:
            return err_result("API key is missing for OpenAI-compatible provider in Settings.")
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                f"{base}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": "You plan Google Workspace tool actions for MITHRAMANDALI STUDIO. Reuse linked spreadsheet_id, document_id, folder_id, and tasklist_id from project context.",
                        },
                        {"role": "user", "content": prompt},
                    ],
                    "tools": openai_tool_definitions(),
                },
            )
            if resp.status_code >= 400:
                return err_result(f"OpenAI tool planning failed ({resp.status_code}): {resp.text[:300]}", retryable=resp.status_code >= 500)
            data = resp.json()
            msg = data["choices"][0]["message"]
            assistant_message = msg.get("content") or ""
            import json as _json

            for tc in msg.get("tool_calls") or []:
                fn = tc.get("function") or {}
                name = fn.get("name", "")
                raw_args = fn.get("arguments") or "{}"
                try:
                    args = _json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                except Exception:
                    args = {}
                proposed_calls.append(await _package_call(name, args))
        return ok_result({"provider": "openai_compatible", "model": model, "assistant_message": assistant_message, "tool_calls": proposed_calls})

    return err_result(f"Provider '{provider}' does not expose structured JSON function-calling; use the manual Workspace Tool Runner below.")


async def expand_mind_map_node(
    *,
    node_text: str,
    ancestor_path: list[str],
    expand_mode: str = "ideas",
    project_context: str = "",
) -> dict:
    """Expands a Mind Studio node into 3-5 structured child node suggestions using optional configured AI."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none")

    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "suggestions": [],
            "message": "AI provider is not configured (Offline Mode). Add a Gemini, OpenAI, or Ollama provider in Settings to use AI Expand, or press Tab to add child ideas manually.",
        }

    path_str = " -> ".join(p.strip() for p in ancestor_path if p.strip()) or "Root"
    mode_hint = {
        "ideas": "creative story ideas, causal consequences, or thematic extensions",
        "scenes": "concrete playable screenplay scenes with sluglines (INT./EXT.)",
        "beats": "structural narrative beat cards advancing conflict",
        "shots": "cinematic camera setups, framing, and visual moments",
    }.get(expand_mode, "creative story ideas")

    sys_msg = (
        "You are an expert story architect inside MITHRAMANDALI STUDIO. "
        "Return ONLY valid JSON array of 4 objects (between 3 and 5 items), each shaped exactly as: "
        '{"title": "short 3-7 word node title", "category": "Idea|Scene|Beat|Shot|Conflict|Twist|Dialogue", "notes": "1 concise sentence"}'
    )
    user_msg = (
        f"PROJECT FACTS:\n{project_context or 'None'}\n\n"
        f"MIND MAP ANCESTOR PATH: {path_str}\n"
        f"SELECTED NODE TO EXPAND: {node_text.strip()}\n"
        f"FOCUS MODE: {mode_hint}\n\n"
        "Generate 3 to 5 non-cliche child branches."
    )

    def _parse_suggestions(raw_txt: str) -> list[dict]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\[.*\]", cleaned, _re.S)
        candidate = m.group(0) if m else cleaned
        try:
            arr = _json.loads(candidate)
            if isinstance(arr, list):
                out = []
                for item in arr[:5]:
                    if isinstance(item, dict) and item.get("title"):
                        out.append(
                            {
                                "title": str(item.get("title"))[:90],
                                "category": str(item.get("category") or "Idea")[:40],
                                "notes": str(item.get("notes") or "")[:300],
                            }
                        )
                return out
        except Exception:
            pass
        # Clean line fallback if model returned numbered text
        lines = [ln.strip("-*0123456789. \t") for ln in cleaned.splitlines() if ln.strip()]
        return [{"title": ln[:80], "category": expand_mode.capitalize(), "notes": ""} for ln in lines[:4]]

    try:
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "suggestions": [], "message": "Gemini API key is missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={
                        "systemInstruction": {"parts": [{"text": sys_msg}]},
                        "contents": [{"role": "user", "parts": [{"text": user_msg}]}],
                    },
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "suggestions": [], "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                return {"ok": True, "configured": True, "provider": "gemini", "model": model, "suggestions": _parse_suggestions(raw_text), "message": ""}

        if provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "suggestions": [], "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={
                        "model": model,
                        "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}],
                    },
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "suggestions": [], "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
                return {"ok": True, "configured": True, "provider": "openai_compatible", "model": model, "suggestions": _parse_suggestions(raw_text), "message": ""}

        if provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "suggestions": [], "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
                return {"ok": True, "configured": True, "provider": "ollama", "model": model, "suggestions": _parse_suggestions(raw_text), "message": ""}
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "suggestions": [], "message": f"AI Expand request failed: {exc}"}

    return {"ok": False, "configured": False, "provider": provider, "suggestions": [], "message": f"Unknown provider '{provider}'."}


async def run_story_lab_ai_assist(
    *,
    mode: str,
    project_context: str,
    input_text: str = "",
    prior_context: str = "",
    step_title: str = "",
) -> dict:
    """Optional non-destructive Story Lab AI assistant for loglines, Snowflake expansion/critique, character depth, and beats."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none") if ai_cfg.get("enabled") else "none"
    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "mode": mode,
            "suggestion": "",
            "rationale": "",
            "message": "AI provider is not configured in Settings. Story Lab runs locally offline—configure Gemini, OpenAI, or Ollama anytime to enable Story AI Assist.",
        }

    prompts = {
        "sharpen_logline": "Sharpen the filmmaker's logline/premise to maximize stakes, ironies, and emotional hook without changing their core concept. Provide 1 tight primary suggestion + brief rationale.",
        "expand_snowflake_step": f"Expand '{step_title or 'this Snowflake stage'}' directly from the verified prior stage context below. Stay true to existing character names and world facts.",
        "critique_snowflake_step": f"Give constructive story-doctor feedback on '{step_title or 'this Snowflake stage'}': highlight strongest hook, biggest pacing/stakes gap, and 1 concrete fix.",
        "expand_idea": "Develop this raw Story Idea into a punchy 2-sentence dramatic premise with visual potential and an emotional turn.",
        "check_character_depth": "Audit this character's Want vs Need, Fatal Flaw, and Voice/Cadence. Point out any contradiction or missed dramatic tension and suggest 1 sharpening tweak.",
        "suggest_plot_beats": "Suggest 3 concrete story beat cards bridging conflict and turning points based only on verified project facts.",
    }
    task_instruction = prompts.get(mode, "Offer concise, non-destructive creative feedback grounded in verified project facts.")
    sys_msg = (
        f"{SYSTEM_PROMPT}\n\n"
        "Respond with valid JSON formatted strictly as:\n"
        '{"suggestion": "concise usable draft or feedback text", "rationale": "1-2 sentences explaining why it works"}'
    )
    user_msg = (
        f"TASK MODE: {mode}\nINSTRUCTION: {task_instruction}\n\n"
        f"=== VERIFIED PROJECT FACTS ===\n{project_context}\n\n"
        + (f"=== PRIOR STAGE / REFERENCE CONTEXT ===\n{prior_context}\n\n" if prior_context else "")
        + f"=== CURRENT INPUT ===\n{input_text or '(Empty)'}"
    )

    def _parse_assist(raw_txt: str) -> tuple[str, str]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\{.*\}", cleaned, _re.S)
        if m:
            try:
                obj = _json.loads(m.group(0))
                if isinstance(obj, dict) and obj.get("suggestion"):
                    return str(obj.get("suggestion", "")), str(obj.get("rationale", ""))
            except Exception:
                pass
        return cleaned, "Generated grounded suggestion from project context."

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "mode": mode, "suggestion": "", "rationale": "", "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "mode": mode, "suggestion": "", "rationale": "", "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "mode": mode, "suggestion": "", "rationale": "", "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "mode": mode, "suggestion": "", "rationale": "", "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "mode": mode, "suggestion": "", "rationale": "", "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        else:
            return {"ok": False, "configured": False, "provider": provider, "mode": mode, "suggestion": "", "rationale": "", "message": f"Unknown provider '{provider}'."}

        suggestion, rationale = _parse_assist(raw_text)
        return {"ok": True, "configured": True, "provider": provider, "mode": mode, "suggestion": suggestion, "rationale": rationale, "message": ""}
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "mode": mode, "suggestion": "", "rationale": "", "message": f"Story Lab AI assist failed: {exc}"}


async def run_idea_ai_spark(
    *,
    mode: str,
    project_context: str,
    idea_title: str,
    idea_content: str = "",
    idea_category: str = "concept",
    language_tag: str = "tenglish",
) -> dict:
    """Optional Idea Vault AI Spark (twist_it, tenglish_dialogue_variants, visual_metaphor, auto_tag). Never mutates saved ideas."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none") if ai_cfg.get("enabled") else "none"
    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "mode": mode,
            "suggestions": [],
            "rationale": "",
            "message": "No AI provider configured in Settings. Local Idea Vault works offline—configure Gemini, OpenAI, or Ollama in Settings to unlock AI Spark.",
        }

    prompts = {
        "twist_it": "Generate 3 sharp, non-cliche plot twists or ironic subversions spinning off this spark.",
        "tenglish_dialogue_variants": "Write 3 punchy Tenglish (natural Telugu-English mixed in Roman script) dialogue punchline variations preserving the spark's comedic/dramatic rhythm.",
        "visual_metaphor": "Suggest 3 cinematic visual metaphors, camera/framing hooks, or prop motifs expressing this spark visually.",
        "auto_tag": "Suggest 4 concise lowercase single-or-two-word tags (no # prefix) describing theme, setting, mood, and format.",
    }
    sys_msg = (
        f"{SYSTEM_PROMPT}\n\n"
        "Respond strictly with valid JSON:\n"
        '{"suggestions": ["option 1", "option 2", "option 3"], "rationale": "1 brief sentence explaining the creative angle"}'
    )
    user_msg = (
        f"MODE: {mode}\nINSTRUCTION: {prompts.get(mode, prompts['twist_it'])}\n"
        f"LANGUAGE STYLE: {language_tag} | CATEGORY: {idea_category}\n\n"
        f"=== VERIFIED PROJECT FACTS ===\n{project_context}\n\n"
        f"=== SPARK ===\nTitle: {idea_title}\nNotes: {idea_content or '(No extra notes)'}"
    )

    def _parse_spark(raw_txt: str) -> tuple[list[str], str]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\{.*\}", cleaned, _re.S)
        if m:
            try:
                obj = _json.loads(m.group(0))
                if isinstance(obj, dict) and isinstance(obj.get("suggestions"), list):
                    opts = [str(x).strip() for x in obj["suggestions"] if str(x).strip()][:5]
                    return opts, str(obj.get("rationale", ""))
            except Exception:
                pass
        lines = [ln.strip("-*0123456789. \t") for ln in cleaned.splitlines() if ln.strip()]
        return lines[:4], "Generated non-destructive creative options."

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "mode": mode, "suggestions": [], "rationale": "", "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "mode": mode, "suggestions": [], "rationale": "", "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "mode": mode, "suggestions": [], "rationale": "", "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "mode": mode, "suggestions": [], "rationale": "", "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "mode": mode, "suggestions": [], "rationale": "", "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        else:
            return {"ok": False, "configured": False, "provider": provider, "mode": mode, "suggestions": [], "rationale": "", "message": f"Unknown provider '{provider}'."}

        suggestions, rationale = _parse_spark(raw_text)
        return {"ok": True, "configured": True, "provider": provider, "mode": mode, "suggestions": suggestions, "rationale": rationale, "message": ""}
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "mode": mode, "suggestions": [], "rationale": "", "message": f"AI Spark failed: {exc}"}


async def braindump_to_mind_subtree(
    *,
    raw_notes: str,
    target_parent_label: str = "",
    project_context: str = "",
) -> dict:
    """Converts messy English/Tenglish/Telugu brain-dump notes into a structured JSON subtree preview."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none")

    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "root_label": "",
            "branches": [],
            "message": "AI provider is not configured (Offline Mode). Configure Gemini, OpenAI, or Ollama in Settings to convert messy brain-dumps with AI, or use Paste Outline / Import Markdown.",
        }

    sys_msg = (
        f"{SYSTEM_PROMPT}\n\n"
        "Convert messy filmmaking notes (English, Tenglish, or Telugu) into a concise Mind Studio subtree. "
        "Respond strictly with valid JSON matching this schema:\n"
        '{"root_label": "short topic label", "branches": [{"title": "branch title", "node_type": "ideaNode", "category": "Plot point|Character|Conflict|Scene|Shot|Visual idea|Dialogue|Audio / SFX", "notes": "1 brief line", "children": [{"title": "sub-node title", "node_type": "ideaNode", "category": "Scene", "notes": ""}]}]}'
    )
    user_msg = (
        f"PROJECT CONTEXT:\n{project_context or 'None'}\n\n"
        f"ATTACH UNDER NODE: {target_parent_label.strip() or 'Root Topic'}\n\n"
        f"RAW BRAIN-DUMP NOTES:\n{raw_notes.strip()}"
    )

    def _normalize_branch(item: dict, depth: int = 0) -> dict | None:
        if not isinstance(item, dict):
            return None
        title = str(item.get("title") or "").strip()[:100]
        if not title:
            return None
        node_type = str(item.get("node_type") or "ideaNode")
        if node_type not in ("ideaNode", "sketchNode", "studioLinkNode", "mediaNode"):
            node_type = "ideaNode"
        kids_raw = item.get("children") or []
        kids: list[dict] = []
        if depth < 2 and isinstance(kids_raw, list):
            for ch in kids_raw[:6]:
                norm = _normalize_branch(ch, depth + 1)
                if norm:
                    kids.append(norm)
        return {
            "title": title,
            "node_type": node_type,
            "category": str(item.get("category") or "Idea")[:40],
            "notes": str(item.get("notes") or "")[:300],
            "children": kids,
        }

    def _parse_tree(raw_txt: str) -> tuple[str, list[dict]]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\{.*\}", cleaned, _re.S)
        if m:
            try:
                obj = _json.loads(m.group(0))
                if isinstance(obj, dict) and isinstance(obj.get("branches"), list):
                    branches = [b for b in (_normalize_branch(x) for x in obj["branches"][:7]) if b]
                    return str(obj.get("root_label") or target_parent_label or "Brain-Dump Subtree")[:90], branches
            except Exception:
                pass
        lines = [ln.strip("-*0123456789. \t") for ln in cleaned.splitlines() if ln.strip()]
        fallback_branches = [
            {"title": ln[:85], "node_type": "ideaNode", "category": "Idea", "notes": "", "children": []}
            for ln in lines[:6]
        ]
        return (target_parent_label or "Brain-Dump Subtree")[:90], fallback_branches

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "root_label": "", "branches": [], "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "root_label": "", "branches": [], "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "root_label": "", "branches": [], "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "root_label": "", "branches": [], "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "root_label": "", "branches": [], "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        else:
            return {"ok": False, "configured": False, "provider": provider, "root_label": "", "branches": [], "message": f"Unknown provider '{provider}'."}

        root_label, branches = _parse_tree(raw_text)
        return {
            "ok": True,
            "configured": True,
            "provider": provider,
            "root_label": root_label,
            "branches": branches,
            "message": "",
        }
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "root_label": "", "branches": [], "message": f"AI Brain-Dump failed: {exc}"}


async def suggest_beats_ai(
    *,
    mode: str,
    project_context: str,
    beats_summary: str,
    acts_summary: str,
    target_duration_sec: int = 600,
    focus_act_title: str = "",
) -> dict:
    """Optional Beat Coach (suggest_next_beat, tighten_pacing, check_structure_gaps, tension_audit)."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none") if ai_cfg.get("enabled") else "none"
    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "mode": mode,
            "suggestions": [],
            "rationale": "",
            "message": "No AI provider configured in Settings. Beat Board works 100% offline—configure Gemini, OpenAI, or Ollama in Settings to unlock AI Beat Coach.",
        }

    instructions = {
        "suggest_next_beat": (
            f"Suggest 2-3 high-impact next story beats"
            + (f" for '{focus_act_title}'" if focus_act_title else "")
            + " grounded in the Story Foundation and existing beats."
        ),
        "tighten_pacing": (
            f"Compare the current beats against the target runtime of {target_duration_sec}s and suggest 2-3 sharper beat merges, cuts, or pace-raising beats."
        ),
        "check_structure_gaps": (
            "Inspect Acts 1/2/3 for missing story turns (e.g., Inciting Incident, Midpoint, All Is Lost, Climax, Resolution) and suggest 2-3 concrete beats to fill the gaps."
        ),
        "tension_audit": (
            "Audit emotional tension progression and value shifts (+ -> - or - -> +), suggesting 2-3 beats or reversals to prevent flat middle sections."
        ),
    }

    sys_msg = (
        f"{SYSTEM_PROMPT}\n\n"
        "Respond strictly with valid JSON matching this schema:\n"
        '{"rationale": "1-2 concise sentences", "suggestions": [{"title": "...", "act_title": "Act 2", "beat_type": "midpoint", "description": "...", "tension_level": 7, "value_shift": "+ -> -", "estimated_duration_sec": 45, "int_ext": "INT.", "time_of_day": "NIGHT"}]}'
    )
    user_msg = (
        f"MODE: {mode}\n"
        f"TASK: {instructions.get(mode, instructions['suggest_next_beat'])}\n"
        f"TARGET RUNTIME: {target_duration_sec}s\n\n"
        f"=== ACTS ===\n{acts_summary}\n\n"
        f"=== CURRENT BEATS ===\n{beats_summary or '(No beats yet)'}\n\n"
        f"=== PROJECT FACTS ===\n{project_context}"
    )

    def _parse_beats_json(raw_txt: str) -> tuple[list[dict], str]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\{.*\}", cleaned, _re.S)
        if m:
            try:
                obj = _json.loads(m.group(0))
                if isinstance(obj, dict) and isinstance(obj.get("suggestions"), list):
                    norm_list: list[dict] = []
                    for item in obj["suggestions"][:5]:
                        if not isinstance(item, dict):
                            continue
                        t = str(item.get("title") or "").strip()[:200]
                        if not t:
                            continue
                        try:
                            tens = min(10, max(1, int(item.get("tension_level") or 6)))
                        except Exception:
                            tens = 6
                        try:
                            dur = min(3600, max(5, int(item.get("estimated_duration_sec") or 45)))
                        except Exception:
                            dur = 45
                        norm_list.append(
                            {
                                "title": t,
                                "act_title": str(item.get("act_title") or focus_act_title or "Act 1")[:120],
                                "beat_type": str(item.get("beat_type") or "beat")[:40],
                                "description": str(item.get("description") or "")[:600],
                                "tension_level": tens,
                                "value_shift": str(item.get("value_shift") or "+ -> -")[:24],
                                "estimated_duration_sec": dur,
                                "int_ext": str(item.get("int_ext") or "INT.")[:20],
                                "time_of_day": str(item.get("time_of_day") or "DAY")[:40],
                            }
                        )
                    return norm_list, str(obj.get("rationale") or "")
            except Exception:
                pass
        return [], "Could not parse structured AI suggestions."

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "mode": mode, "suggestions": [], "rationale": "", "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "mode": mode, "suggestions": [], "rationale": "", "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "mode": mode, "suggestions": [], "rationale": "", "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "mode": mode, "suggestions": [], "rationale": "", "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "mode": mode, "suggestions": [], "rationale": "", "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        else:
            return {"ok": False, "configured": False, "provider": provider, "mode": mode, "suggestions": [], "rationale": "", "message": f"Unknown provider '{provider}'."}

        suggestions, rationale = _parse_beats_json(raw_text)
        return {"ok": True, "configured": True, "provider": provider, "mode": mode, "suggestions": suggestions, "rationale": rationale, "message": ""}
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "mode": mode, "suggestions": [], "rationale": "", "message": f"AI Beat Coach failed: {exc}"}


async def rewrite_screenplay_selection_ai(
    *,
    mode: str,
    selected_text: str,
    element_type: str = "action",
    project_context: str = "",
    scene_context: str = "",
    custom_instruction: str = "",
) -> dict:
    """Optional Screenplay AI Rewrite (punch_up_tenglish, natural_telugu_flow, tighten_action, comedy_tag, custom_instruction)."""
    import json as _json
    import re as _re

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = ai_cfg.get("provider", "none") if ai_cfg.get("enabled") else "none"
    if provider == "none":
        return {
            "ok": False,
            "configured": False,
            "provider": "none",
            "mode": mode,
            "original_text": selected_text,
            "rewritten_text": "",
            "rationale": "",
            "message": "No AI provider configured in Settings. Screenplay Writer works 100% offline—configure Gemini, OpenAI, or Ollama in Settings to unlock inline AI Rewrite.",
        }

    instructions = {
        "punch_up_tenglish": "Punch up this dialogue or beat in crisp, natural Telugu GenZ Tenglish (Roman Telugu mixed naturally with English) without forcing formal translation.",
        "natural_telugu_flow": "Refine any Telugu Unicode or mixed Telugu-Tenglish phrasing so spoken rhythm sounds completely natural and cinematic.",
        "tighten_action": "Tighten this action line into vivid, economical present-tense visual camera writing (1-2 sharp sentences).",
        "comedy_tag": "Add a dry, deadpan comedy button or reaction twist matching the scene's tone.",
        "custom_instruction": custom_instruction.strip() or "Improve pacing and dialogue sharpness while preserving character voice.",
    }

    sys_msg = (
        f"{SYSTEM_PROMPT}\n\n"
        "Respond strictly with valid JSON:\n"
        '{"rewritten_text": "only the replacement script text without quotes or markdown", "rationale": "1 brief sentence explaining what improved"}'
    )
    user_msg = (
        f"MODE: {mode}\n"
        f"ELEMENT TYPE: {element_type}\n"
        f"INSTRUCTION: {instructions.get(mode, instructions['custom_instruction'])}\n\n"
        f"=== SCENE CONTEXT ===\n{scene_context or '(Current scene)'}\n\n"
        f"=== PROJECT FACTS ===\n{project_context}\n\n"
        f"=== SELECTED TEXT ===\n{selected_text}"
    )

    def _parse_rw(raw_txt: str) -> tuple[str, str]:
        cleaned = raw_txt.strip()
        m = _re.search(r"\{.*\}", cleaned, _re.S)
        if m:
            try:
                obj = _json.loads(m.group(0))
                if isinstance(obj, dict) and obj.get("rewritten_text"):
                    return str(obj["rewritten_text"]).strip(), str(obj.get("rationale") or "")
            except Exception:
                pass
        return cleaned, "Generated optional rewrite suggestion."

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": f"Gemini error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": f"OpenAI error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": f"Ollama error ({resp.status_code}): {resp.text[:250]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        else:
            return {"ok": False, "configured": False, "provider": provider, "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": f"Unknown provider '{provider}'."}

        rewritten, rationale = _parse_rw(raw_text)
        return {
            "ok": True,
            "configured": True,
            "provider": provider,
            "mode": mode,
            "original_text": selected_text,
            "rewritten_text": rewritten,
            "rationale": rationale,
            "message": "",
        }
    except Exception as exc:
        return {"ok": False, "configured": True, "provider": provider, "mode": mode, "original_text": selected_text, "rewritten_text": "", "rationale": "", "message": f"AI Rewrite failed: {exc}"}

from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.ai_copilot import AIMessage, AIStagingAction, AIThread
from app.models.visual_prod import AISuggestion, ProductionTask
from app.routers.projects import get_project_or_404, log_activity
from app.schemas.production import (
    AIContextScope,
    AIMessageOut,
    AIQuickTaskFromAuditRequest,
    AIStagingActionOut,
    AIStagingApplyRequest,
    AIStreamRequest,
    AIThreadCreate,
    AIThreadOut,
    AIThreadUpdate,
)
from app.services.ai_copilot_service import (
    AI_MODE_SPECS,
    apply_staging_action,
    build_context_preview,
    run_deterministic_local_audit,
    stream_copilot_turn,
)

router = APIRouter(prefix="/api/ai", tags=["ai-copilot"])


def _safe_json(raw: str, fallback: Any) -> Any:
    try:
        return json.loads(raw) if raw else fallback
    except Exception:
        return fallback


def _serialize_thread(db: Session, th: AIThread) -> AIThreadOut:
    msgs = (
        db.query(AIMessage)
        .filter(AIMessage.thread_id == th.id)
        .order_by(AIMessage.created_at.desc())
        .all()
    )
    preview = ""
    if msgs:
        preview = (msgs[0].content_markdown or "").replace("\n", " ").strip()[:110]
    return AIThreadOut(
        id=th.id,
        project_id=th.project_id,
        title=th.title,
        mode=th.mode,
        pinned_context=_safe_json(th.pinned_context_json, {}),
        provider_override=th.provider_override,
        is_archived=th.is_archived,
        message_count=len(msgs),
        last_message_preview=preview,
        created_at=th.created_at,
        updated_at=th.updated_at,
    )


def _serialize_message(m: AIMessage) -> AIMessageOut:
    return AIMessageOut(
        id=m.id,
        thread_id=m.thread_id,
        project_id=m.project_id,
        role=m.role,
        content_markdown=m.content_markdown,
        verified_facts=_safe_json(m.verified_facts_json, {}),
        proposed_actions=_safe_json(m.proposed_actions_json, []),
        provider_used=m.provider_used,
        model_used=m.model_used,
        usage=_safe_json(m.usage_json, {}),
        created_at=m.created_at,
    )


def _serialize_staging(row: AIStagingAction) -> AIStagingActionOut:
    return AIStagingActionOut(
        id=row.id,
        project_id=row.project_id,
        thread_id=row.thread_id,
        message_id=row.message_id,
        legacy_suggestion_id=row.legacy_suggestion_id,
        action_type=row.action_type,
        title=row.title,
        target_entity_type=row.target_entity_type,
        target_entity_id=row.target_entity_id,
        original_text=row.original_text,
        proposed_text=row.proposed_text,
        payload=_safe_json(row.payload_json, {}),
        rationale=row.rationale,
        status=row.status,
        applied_entity_id=row.applied_entity_id,
        applied_snapshot_id=row.applied_snapshot_id,
        created_at=row.created_at,
    )


class SaveStagingPayload(BaseModel):
    thread_id: Optional[str] = None
    message_id: Optional[str] = None
    action_type: str = "idea_vault"
    title: str
    target_entity_type: str = ""
    target_entity_id: str = ""
    original_text: str = ""
    proposed_text: str
    rationale: str = ""
    payload: dict[str, Any] = {}


class LocalAuditPayload(BaseModel):
    thread_id: Optional[str] = None
    save_to_thread: bool = False


@router.get("/modes")
def list_ai_modes():
    return {
        "modes": [
            {"id": k, "label": v["label"], "description": v["description"]}
            for k, v in AI_MODE_SPECS.items()
        ]
    }


@router.post("/{project_id}/context-preview")
def api_context_preview(project_id: str, scope: AIContextScope, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    return build_context_preview(db, project_id, scope.model_dump())


@router.post("/{project_id}/local-audit")
def api_local_audit(
    project_id: str,
    payload: Optional[LocalAuditPayload] = None,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    report = run_deterministic_local_audit(db, project_id)

    if payload and payload.save_to_thread and payload.thread_id:
        th = db.query(AIThread).filter(AIThread.id == payload.thread_id, AIThread.project_id == project_id).first()
        if th:
            bullets = "\n".join(
                f"- **[{f['module']}]** {f['title']} — {f['detail']}" for f in report["findings"]
            )
            md = report["summary_markdown"] + ("\n\n" + bullets if bullets else "\n\nAll checked studio modules look healthy.")
            msg = AIMessage(
                thread_id=th.id,
                project_id=project_id,
                role="system_audit",
                content_markdown=md,
                verified_facts_json=json.dumps({"findings": report["findings"]}, ensure_ascii=False),
                proposed_actions_json="[]",
                provider_used="local_audit",
                model_used="sqlite-inspector",
                usage_json="{}",
            )
            db.add(msg)
            db.commit()
            db.refresh(msg)
            report["saved_message"] = _serialize_message(msg).model_dump()

    return report


@router.post("/{project_id}/local-audit/create-task", status_code=201)
def api_audit_create_task(
    project_id: str,
    payload: AIQuickTaskFromAuditRequest,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    count = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).count()
    task = ProductionTask(
        project_id=project_id,
        title=payload.title.strip()[:200],
        department=payload.department.strip()[:60] or "Direction",
        priority=payload.priority.strip().capitalize() or "Medium",
        status="Not started",
        description=payload.description.strip(),
        linked_entity_type=payload.linked_entity_type or None,
        linked_entity_id=payload.linked_entity_id or None,
        linked_entity_label=payload.linked_entity_label or "",
        sort_order=count,
    )
    db.add(task)
    db.flush()
    log_activity(db, project_id, "Production Manager", "audit_task_created", f"Created audit task '{task.title}'.")
    db.commit()
    db.refresh(task)
    return {"id": task.id, "title": task.title, "department": task.department, "status": task.status}


@router.get("/{project_id}/threads", response_model=list[AIThreadOut])
def list_ai_threads(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(AIThread)
        .filter(AIThread.project_id == project_id, AIThread.is_archived == False)  # noqa: E712
        .order_by(AIThread.updated_at.desc())
        .all()
    )
    return [_serialize_thread(db, r) for r in rows]


@router.post("/{project_id}/threads", response_model=AIThreadOut, status_code=201)
def create_ai_thread(project_id: str, payload: AIThreadCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    row = AIThread(
        project_id=project_id,
        title=payload.title.strip()[:200] or "New Co-Pilot Session",
        mode=payload.mode if payload.mode in AI_MODE_SPECS else "story_doctor",
        pinned_context_json=json.dumps(payload.pinned_context or {}, ensure_ascii=False),
        provider_override=payload.provider_override.strip()[:60],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_thread(db, row)


@router.patch("/{project_id}/threads/{thread_id}", response_model=AIThreadOut)
def update_ai_thread(
    project_id: str,
    thread_id: str,
    payload: AIThreadUpdate,
    db: Session = Depends(get_db),
):
    row = db.query(AIThread).filter(AIThread.id == thread_id, AIThread.project_id == project_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Thread not found.")
    if payload.title is not None:
        row.title = payload.title.strip()[:200] or row.title
    if payload.mode is not None and payload.mode in AI_MODE_SPECS:
        row.mode = payload.mode
    if payload.pinned_context is not None:
        row.pinned_context_json = json.dumps(payload.pinned_context, ensure_ascii=False)
    if payload.provider_override is not None:
        row.provider_override = payload.provider_override.strip()[:60]
    if payload.is_archived is not None:
        row.is_archived = payload.is_archived
    db.commit()
    db.refresh(row)
    return _serialize_thread(db, row)


@router.delete("/{project_id}/threads/{thread_id}")
def delete_ai_thread(project_id: str, thread_id: str, db: Session = Depends(get_db)):
    row = db.query(AIThread).filter(AIThread.id == thread_id, AIThread.project_id == project_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Thread not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True}


@router.get("/{project_id}/threads/{thread_id}/messages", response_model=list[AIMessageOut])
def list_thread_messages(project_id: str, thread_id: str, db: Session = Depends(get_db)):
    th = db.query(AIThread).filter(AIThread.id == thread_id, AIThread.project_id == project_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Thread not found.")
    rows = (
        db.query(AIMessage)
        .filter(AIMessage.thread_id == thread_id)
        .order_by(AIMessage.created_at.asc())
        .all()
    )
    return [_serialize_message(m) for m in rows]


@router.post("/{project_id}/threads/{thread_id}/stream")
async def stream_ai_thread(
    project_id: str,
    thread_id: str,
    payload: AIStreamRequest,
    db: Session = Depends(get_db),
):
    th = db.query(AIThread).filter(AIThread.id == thread_id, AIThread.project_id == project_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Thread not found.")
    mode = payload.mode if payload.mode in AI_MODE_SPECS else th.mode

    return StreamingResponse(
        stream_copilot_turn(
            db=db,
            project_id=project_id,
            thread=th,
            user_message=payload.message,
            mode=mode,
            scope=payload.scope.model_dump(),
            include_workspace_tools=payload.include_workspace_tools,
            save_user_message=payload.save_user_message,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{project_id}/staging", response_model=list[AIStagingActionOut])
def list_staging_actions(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(AIStagingAction)
        .filter(AIStagingAction.project_id == project_id)
        .order_by(AIStagingAction.created_at.desc())
        .all()
    )
    migrated_legacy_ids = {r.legacy_suggestion_id for r in rows if r.legacy_suggestion_id}

    # Include any existing legacy ai_suggestions transparently so prior suggestions remain visible
    legacy_rows = (
        db.query(AISuggestion)
        .filter(AISuggestion.project_id == project_id)
        .order_by(AISuggestion.created_at.desc())
        .all()
    )
    for leg in legacy_rows:
        if leg.id in migrated_legacy_ids:
            continue
        mirror = AIStagingAction(
            project_id=project_id,
            legacy_suggestion_id=leg.id,
            action_type="idea_vault",
            title=f"[{leg.feature_area}] {leg.prompt_summary[:80]}",
            target_entity_type=leg.target_entity_type,
            target_entity_id=leg.target_entity_id,
            original_text=leg.original_excerpt,
            proposed_text=leg.suggested_content,
            payload_json=json.dumps({"category": "concept", "facts_used": leg.facts_used}, ensure_ascii=False),
            rationale=f"Migrated suggestion ({leg.provider_name}/{leg.model_name})",
            status="applied" if leg.status == "accepted" else leg.status,
        )
        db.add(mirror)
        db.flush()
        rows.append(mirror)
    db.commit()

    rows.sort(key=lambda r: r.created_at, reverse=True)
    return [_serialize_staging(r) for r in rows]


@router.post("/{project_id}/staging", response_model=AIStagingActionOut, status_code=201)
def create_staging_action(project_id: str, payload: SaveStagingPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    row = AIStagingAction(
        project_id=project_id,
        thread_id=payload.thread_id,
        message_id=payload.message_id,
        action_type=payload.action_type,
        title=payload.title.strip()[:240],
        target_entity_type=payload.target_entity_type,
        target_entity_id=payload.target_entity_id,
        original_text=payload.original_text,
        proposed_text=payload.proposed_text,
        payload_json=json.dumps(payload.payload or {}, ensure_ascii=False),
        rationale=payload.rationale,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_staging(row)


@router.post("/{project_id}/staging/{action_id}/apply", response_model=AIStagingActionOut)
def api_apply_staging_action(
    project_id: str,
    action_id: str,
    payload: AIStagingApplyRequest,
    db: Session = Depends(get_db),
):
    try:
        updated = apply_staging_action(
            db,
            project_id,
            action_id,
            decision=payload.decision,
            target_scene_id=payload.target_scene_id,
            override_title=payload.override_title,
            override_text=payload.override_text,
        )
        return _serialize_staging(updated)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

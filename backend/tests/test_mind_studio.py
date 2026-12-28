from __future__ import annotations

import base64
import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
import pytest

from app import config as studio_config
from app.main import app


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch):
    cfg_path = tmp_path / "settings.json"
    monkeypatch.setattr(studio_config, "APP_SETTINGS_PATH", cfg_path)
    return cfg_path


def test_mind_studio_board_sketch_promote_and_ai_expand(isolated_env, monkeypatch):
    with TestClient(app) as client:
        # 1. Create a clean temporary project for Mind Studio tests
        proj_resp = client.post(
            "/api/projects",
            json={
                "title": "Mind Studio Test Slate",
                "project_type": "Short film",
                "genre": "Thriller",
                "language": "Tenglish",
            },
        )
        assert proj_resp.status_code == 201
        project_id = proj_resp.json()["id"]
        project_slug = proj_resp.json()["slug"]

        try:
            # 2. Board CRUD & starter graph creation
            b_create = client.post(
                "/api/mindmaps",
                json={"project_id": project_id, "title": "Main Story Graph"},
            )
            assert b_create.status_code == 201
            board = b_create.json()
            board_id = board["id"]
            assert board["title"] == "Main Story Graph"
            parsed_graph = json.loads(board["graph_json"])
            assert len(parsed_graph["nodes"]) == 4

            b_list = client.get(f"/api/mindmaps?project_id={project_id}")
            assert b_list.status_code == 200
            assert any(item["id"] == board_id for item in b_list.json())

            # 3. Update graph_json & whiteboard_json (auto-save endpoint)
            updated_wb = json.dumps({"elements": [{"id": "rect1", "type": "rectangle"}], "appState": {}})
            b_upd = client.put(
                f"/api/mindmaps/{board_id}",
                json={
                    "title": "Updated Story Graph",
                    "whiteboard_json": updated_wb,
                },
            )
            assert b_upd.status_code == 200
            assert b_upd.json()["title"] == "Updated Story Graph"
            assert "rect1" in b_upd.json()["whiteboard_json"]

            # 4. SketchNode persistence (Excalidraw scene_json + SVG preview)
            sk_resp = client.put(
                f"/api/mindmaps/{board_id}/sketches/sketch_node_1",
                json={
                    "title": "Stairwell Framing",
                    "scene_json": json.dumps({"elements": [{"id": "line_1", "type": "line"}]}),
                    "svg_preview": '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40"/></svg>',
                },
            )
            assert sk_resp.status_code == 200
            fetched = client.get(f"/api/mindmaps/{board_id}").json()
            assert "sketch_node_1" in fetched["sketches"]
            assert "<svg" in fetched["sketches"]["sketch_node_1"]["svg_preview"]

            # 5. Promote node to Screenplay Scene & Visual Prod Shot
            pr_scene = client.post(
                f"/api/mindmaps/{board_id}/promote",
                json={"node_id": "node_premise", "target_type": "scene", "title": "Rooftop Confrontation", "notes": "Thunderstorm outside"},
            )
            assert pr_scene.status_code == 200
            assert pr_scene.json()["target_type"] == "scene"
            scenes = client.get(f"/api/projects/{project_id}/scenes").json()
            assert any("ROOFTOP CONFRONTATION" in s["slugline"] for s in scenes)

            pr_shot = client.post(
                f"/api/mindmaps/{board_id}/promote",
                json={"node_id": "node_visual", "target_type": "shot", "title": "Low Angle Rain", "notes": "24mm wide"},
            )
            assert pr_shot.status_code == 200
            assert pr_shot.json()["target_type"] == "shot"
            shots = client.get(f"/api/projects/{project_id}/shots").json()
            assert any(sh["title"] == "Low Angle Rain" for sh in shots)

            # 6. AI Expand offline contract (provider='none' -> graceful non-crashing response)
            studio_config.save_app_settings({"ai": {"provider": "none", "enabled": False}})
            exp_off = client.post(
                f"/api/mindmaps/{board_id}/ai-expand",
                json={
                    "node_id": "node_root",
                    "node_text": "Midnight Tea Betrayal",
                    "ancestor_path": ["Root", "Midnight Tea Betrayal"],
                    "expand_mode": "ideas",
                },
            )
            assert exp_off.status_code == 200
            assert exp_off.json()["ok"] is False
            assert exp_off.json()["configured"] is False
            assert exp_off.json()["suggestions"] == []

            # 7. AI Expand configured contract (mocked Gemini JSON array response)
            studio_config.save_app_settings({"ai": {"provider": "gemini", "enabled": True, "gemini_api_key": "fake-key", "gemini_model": "gemini-2.5-flash"}})

            def gemini_handler(_req: httpx.Request) -> httpx.Response:
                items = [
                    {"title": "Poisoned Flask Twist", "category": "Twist", "notes": "Chai thermos swaps owners"},
                    {"title": "Silence Before Kettle Boil", "category": "Tension", "notes": "Sound drops out"},
                    {"title": "Watchman Flashlight Reveal", "category": "Scene", "notes": "Beam catches torn note"},
                ]
                return httpx.Response(
                    200,
                    json={"candidates": [{"content": {"parts": [{"text": json.dumps(items)}]}}]},
                )

            transport = httpx.MockTransport(gemini_handler)
            orig_client = httpx.AsyncClient

            class MockClient(orig_client):
                def __init__(self, *args, **kwargs):
                    kwargs["transport"] = transport
                    super().__init__(*args, **kwargs)

            monkeypatch.setattr("app.services.ai_service.httpx.AsyncClient", MockClient)
            exp_on = client.post(
                f"/api/mindmaps/{board_id}/ai-expand",
                json={
                    "node_id": "node_root",
                    "node_text": "Midnight Tea Betrayal",
                    "ancestor_path": ["Core Idea", "Midnight Tea Betrayal"],
                    "expand_mode": "ideas",
                },
            )
            assert exp_on.status_code == 200
            exp_json = exp_on.json()
            assert exp_json["ok"] is True
            assert len(exp_json["suggestions"]) == 3
            assert exp_json["suggestions"][0]["title"] == "Poisoned Flask Twist"

            # 8. Snapshot upload error handling when Google disconnected vs valid payload
            snap_res = client.post(
                f"/api/mindmaps/{board_id}/snapshot-drive",
                json={
                    "filename": "test.png",
                    "mime_type": "image/png",
                    "content_base64": base64.b64encode(b"fake-png").decode("ascii"),
                },
            )
            assert snap_res.status_code == 200
            assert "ok" in snap_res.json()

            # 9. Delete board cascade cleanup
            del_board = client.delete(f"/api/mindmaps/{board_id}")
            assert del_board.status_code == 200
            assert client.get(f"/api/mindmaps/{board_id}").status_code == 404
        finally:
            client.delete(f"/api/projects/{project_id}?confirm_slug={project_slug}")


def test_mind_studio_templates_braindump_imports_and_google_sync(isolated_env, monkeypatch):
    with TestClient(app) as client:
        proj_resp = client.post(
            "/api/projects",
            json={
                "title": "Midnight Chai Short",
                "project_type": "Short film",
                "genre": "Comedy Thriller",
                "language": "Tenglish",
            },
        )
        assert proj_resp.status_code == 201
        project_id = proj_resp.json()["id"]
        project_slug = proj_resp.json()["slug"]

        try:
            # 1. Starter templates reference active project title dynamically
            b_beats = client.post(
                "/api/mindmaps",
                json={"project_id": project_id, "title": "Beats Web", "template_key": "short_film_beats"},
            )
            assert b_beats.status_code == 201
            beats_graph = json.loads(b_beats.json()["graph_json"])
            assert len(beats_graph["nodes"]) >= 6
            assert beats_graph["nodes"][0]["data"]["label"] == "Midnight Chai Short"
            beats_board_id = b_beats.json()["id"]

            b_teaser = client.post(
                "/api/mindmaps",
                json={"project_id": project_id, "title": "Teaser Map", "template_key": "teaser_sfx_map"},
            )
            assert b_teaser.status_code == 201
            teaser_graph = json.loads(b_teaser.json()["graph_json"])
            assert "Midnight Chai Short" in teaser_graph["nodes"][0]["data"]["label"]

            # 2. PATCH rename, POST duplicate (including sketches), DELETE
            patch_res = client.patch(
                f"/api/mindmaps/{beats_board_id}",
                json={"title": "Beats Web v2", "description": "Primary act structure"},
            )
            assert patch_res.status_code == 200
            assert patch_res.json()["title"] == "Beats Web v2"
            assert patch_res.json()["description"] == "Primary act structure"

            dup_res = client.post(f"/api/mindmaps/{beats_board_id}/duplicate")
            assert dup_res.status_code == 201
            dup_id = dup_res.json()["id"]
            assert dup_id != beats_board_id
            assert dup_res.json()["title"] == "Beats Web v2 (Copy)"

            # 3. Promote node to Beat Board
            beat_promo = client.post(
                f"/api/mindmaps/{beats_board_id}/promote",
                json={"node_id": "b_hook", "target_type": "beat", "title": "Cold Open Kettle", "notes": "Hostel panic"},
            )
            assert beat_promo.status_code == 200
            assert beat_promo.json()["target_type"] == "beat"
            assert beat_promo.json()["module"] == "beat-board"

            # 4. /ai-braindump offline + mocked Gemini preview tree
            studio_config.save_app_settings({"ai": {"provider": "none", "enabled": False}})
            bd_off = client.post(
                f"/api/mindmaps/{beats_board_id}/ai-braindump",
                json={"raw_notes": "Ram forgets charger in corridor, hostel boys panic", "target_parent_label": "Cold Open"},
            )
            assert bd_off.status_code == 200
            assert bd_off.json()["ok"] is False
            assert bd_off.json()["configured"] is False
            assert bd_off.json()["branches"] == []

            studio_config.save_app_settings({"ai": {"provider": "gemini", "enabled": True, "gemini_api_key": "fake-key"}})

            def braindump_handler(_req: httpx.Request) -> httpx.Response:
                tree = {
                    "root_label": "Hostel Power Cut",
                    "branches": [
                        {
                            "title": "Corridor Panic",
                            "node_type": "ideaNode",
                            "category": "Conflict",
                            "notes": "2 AM darkness",
                            "children": [
                                {"title": "Unplugged Charger Reveal", "node_type": "ideaNode", "category": "Scene", "notes": ""}
                            ],
                        }
                    ],
                }
                return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(tree)}]}}]})

            transport = httpx.MockTransport(braindump_handler)
            orig_client = httpx.AsyncClient

            class MockClient(orig_client):
                def __init__(self, *args, **kwargs):
                    kwargs["transport"] = transport
                    super().__init__(*args, **kwargs)

            monkeypatch.setattr("app.services.ai_service.httpx.AsyncClient", MockClient)
            bd_on = client.post(
                f"/api/mindmaps/{beats_board_id}/ai-braindump",
                json={"raw_notes": "Current poyindi 2 AM, laptop died"},
            )
            assert bd_on.status_code == 200
            assert bd_on.json()["ok"] is True
            assert bd_on.json()["branches"][0]["title"] == "Corridor Panic"

            # 5. Import payload validation (reject malformed/oversized, accept Markdown outline)
            bad_json = client.post(
                f"/api/mindmaps/{dup_id}/import-payload",
                json={"format": "json", "raw_content": "{not-valid-json"},
            )
            assert bad_json.status_code == 400

            oversized = client.post(
                f"/api/mindmaps/{dup_id}/import-payload",
                json={"format": "markdown_tree", "raw_content": "# Big\n" + ("- item\n" * 900000)},
            )
            assert oversized.status_code == 413

            good_md = client.post(
                f"/api/mindmaps/{dup_id}/import-payload",
                json={"format": "markdown_tree", "raw_content": "# Imported Root\n- Act 1 — Setup\n  - Scene 1"},
            )
            assert good_md.status_code == 200
            assert len(json.loads(good_md.json()["graph_json"])["nodes"]) == 3

            # 6. Offline Drive snapshot & Google Doc outline sync handling
            monkeypatch.setattr("app.routers.mindmaps.oauth_manager.get_public_status", lambda: {"connected": False})
            snap_off = client.post(
                f"/api/mindmaps/{beats_board_id}/snapshot-drive",
                json={"filename": "snap.png", "mime_type": "image/png", "content_base64": base64.b64encode(b"png").decode()},
            )
            assert snap_off.status_code == 200
            assert snap_off.json()["offline"] is True

            doc_off = client.post(
                f"/api/mindmaps/{beats_board_id}/google-docs/push",
                json={"outline_markdown": "# Outline\n- Beat 1"},
            )
            assert doc_off.status_code == 200
            assert doc_off.json()["offline"] is True

            # Connected mock reusing mind_map_outline_doc link
            monkeypatch.setattr("app.routers.mindmaps.oauth_manager.get_public_status", lambda: {"connected": True})

            async def fake_create_doc(*, title: str, initial_text: str, folder_id: str = ""):
                return {"ok": True, "data": {"documentId": "doc_mind_1", "webViewLink": "https://docs.google.com/document/d/doc_mind_1/edit"}}

            async def fake_replace_doc(*, document_id: str, full_text: str):
                return {"ok": True, "data": {"documentId": document_id, "revisionId": "rev_2"}}

            monkeypatch.setattr("app.routers.mindmaps.docs_service.create_doc", fake_create_doc)
            monkeypatch.setattr("app.routers.mindmaps.docs_service.replace_doc_content", fake_replace_doc)

            push1 = client.post(
                f"/api/mindmaps/{beats_board_id}/google-docs/push",
                json={"outline_markdown": "# Outline\n- Beat 1"},
            )
            assert push1.status_code == 200
            assert push1.json()["ok"] is True
            assert push1.json()["reused"] is False

            push2 = client.post(
                f"/api/mindmaps/{beats_board_id}/google-docs/push",
                json={"outline_markdown": "# Outline\n- Beat 1\n- Beat 2"},
            )
            assert push2.status_code == 200
            assert push2.json()["ok"] is True
            assert push2.json()["reused"] is True
            assert push2.json()["link"]["google_resource_id"] == "doc_mind_1"

            assert client.delete(f"/api/mindmaps/{dup_id}").status_code == 200
        finally:
            client.delete(f"/api/projects/{project_id}?confirm_slug={project_slug}")

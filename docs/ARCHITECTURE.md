# MITHRAMANDALI STUDIO — Technical Architecture & Data Model

## 1. Core Philosophy
- **Local-First & Zero Lock-In**: Runs completely offline on Windows with SQLite (WAL mode + `PRAGMA foreign_keys=ON`) and structured filesystem directories (`data/projects/<project_slug>/`).
- **Unified Filmmaking Graph**: Every creative artifact connects across stages via normalized relational foreign keys (`idea -> project -> story_foundation / snowflake / characters / locations / storylines -> mind_map_nodes -> beats -> scenes -> audio_markers / timeline_elements -> shots -> storyboard_panels -> production_tasks -> assets`).
- **Sync-Ready Schema**: Every table uses string UUID primary keys, `created_at` / `updated_at` UTC ISO timestamps, and `sync_version` integers so future Google Drive / multi-user cloud sync or desktop Electron/Tauri packaging requires zero rewrite.
- **Optional AI**: AI providers (Gemini, OpenAI-compatible, local Ollama) live behind an extensible backend adapter interface with user-provided keys stored safely outside version control in `data/database/app_settings.json` (never hardcoded, never auto-overwriting approved creative text).

## 2. Technology Stack & Licensing
| Layer | Technology | License | Purpose |
| :--- | :--- | :--- | :--- |
| Frontend UI | React 19 + TypeScript + Vite | MIT | Fast modular desktop-grade SPA |
| Styling | Tailwind CSS v4 + Custom Tokens | MIT | Cinematic Charcoal/Graphite + Mithra Red (`#8F171B`) + Mandali Gold (`#D1A75A`) + Light Mode |
| Icons | Lucide React | ISC | Crisp 1.5px stroke architectural iconography |
| Mind Maps | `@xyflow/react` (React Flow v12) | MIT | Interactive node graphs & Relationship Map |
| Screenplay | `@tiptap/react` + Custom Extensions | MIT | Industry screenplay blocks (English, Tenglish, Telugu Unicode) |
| Audio | `wavesurfer.js` | BSD-3 | Waveform visualization, regions, markers, speed & zoom |
| Drag & Drop | `@dnd-kit/core` + `@dnd-kit/sortable` | MIT | Beat Board & Production Kanban |
| Backend API | FastAPI + Pydantic v2 + Uvicorn | MIT | Typed REST API & local media streaming |
| Database | SQLite (WAL) + SQLAlchemy 2 + Alembic | MIT | Normalized relational storage + versioned migrations |
| Exports | ReportLab (BSD) + python-docx (MIT) | BSD / MIT | Screenplay PDF/DOCX/Fountain/TXT, Shot List CSV/PDF, Storyboard PDF, ZIP Backups |

## 3. Folder Structure
```text
MITHRAMANDALI_STUDIO/
├── app/                # Windows launch scripts
├── backend/            # FastAPI app, SQLAlchemy models, Alembic migrations, services, pytest suite
├── frontend/           # React + Vite + Tailwind workspace
├── data/
│   ├── database/       # mithramandali_studio.db + app_settings.json
│   └── projects/       # Per-project isolated directories (audio/, assets/, storyboards/, exports/, backups/)
├── docs/               # Architecture & user workflows
├── scripts/            # Dev & verification scripts
├── DEVELOPMENT_STATUS.md
└── README.md
```

## 4. Interconnected Entity Graph
- `projects` -> `project_settings`, `notes`, `activity_logs`
- `ideas` -> optional link or conversion to `projects`
- `story_foundations`, `snowflake_stages` -> 1-to-1 / 1-to-many per `project`
- `characters` <-> `character_relationships`
- `locations` (World Building: locations, time periods, world rules, objects, organisations, culture)
- `storylines` -> linked to characters and `scenes`
- `mind_maps` -> `mind_map_nodes` (optionally linked to character/scene/beat/location/idea) + `mind_map_edges`
- `acts` -> `sequences` -> `beats` (convertible to `scenes` with preserved `beat_id` link)
- `scenes` -> `scene_elements` (structured screenplay lines: scene_heading, action, character, dialogue, parenthetical, transition, vo, os) + links to characters, locations, beats
- `audio_tracks` -> `audio_markers` (linked to `scene_id`, `shot_id`) + `audio_sections`
- `timeline_tracks` -> `timeline_elements` (linked to `scene_id`, `shot_id`, `audio_section_id`, `audio_marker_id`)
- `shots` (linked to `scene_id`, `character_id`, `location_id`, `audio_marker_id`) -> `storyboard_panels` (linked to `shot_id`, `scene_id`, `asset_id`)
- `production_tasks` (13 departments, linked to `scene_id`, `shot_id`, `asset_id`)
- `assets` (disk file metadata) -> `asset_links` (scene, character, shot, location)
- `ai_suggestions` (non-destructive drafts with `pending`/`accepted`/`rejected` status)

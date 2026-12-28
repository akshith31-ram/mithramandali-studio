# MITHRAMANDALI STUDIO

A complete, **local-first filmmaking pre-production workspace** designed for a single creator on Windows. Built to take any film, web series, short, trailer, or ad from raw idea to production-ready binder without mandatory subscriptions, cloud lock-in, or paid API dependencies.

## Features Across 15 Connected Modules

1. **Dashboard**: Recent slates, pre-production readiness telemetry, recent scenes, pending tasks, pinned notes, and live activity feed.
2. **Projects**: Create, edit, duplicate, archive, reopen, and safely delete independent project workspaces with dedicated `data/projects/<slug>/` media storage.
3. **Story Lab**:
   - **A. Idea Vault** (tags, categories, search, convert-to-project or link)
   - **B. Story Foundation** (15 structured fields)
   - **C. Snowflake Method** (7 independent stages)
   - **D. Characters** (18 profile fields + reference images)
   - **E. Relationship Map** (interactive React Flow graph)
   - **F. World Building** (locations, eras, rules, objects, organisations, culture)
   - **G. Storylines & Plot** (main plot, subplots, character arcs, scene links)
4. **Mind Maps**: Multi-map React Flow canvas with 10 color-coded node types, autosave, and direct links to Characters/Scenes/Beats/Locations/Ideas.
5. **Beat Board**: `@dnd-kit` drag-and-drop Act 1/2/3 + custom acts & sequences, Board/List/Sequence views, and one-click **Convert Beat -> Screenplay Scene**.
6. **Screenplay**: Custom Tiptap block editor (`Tab` to cycle block types, `Enter` after Character jumps to Dialogue) supporting **English, Tenglish (Roman Telugu), and Telugu Unicode (తెలుగు)** natively, plus Search & Replace, Character Tracking, Scene Reordering, and PDF / DOCX / Fountain / TXT export.
7. **Audio Studio**: WaveSurfer.js waveform playback (MP3, WAV, OGG, M4A, FLAC, WebM), variable playback speed, zoom, region selection, categorized timestamp markers, sections, and Audio-to-Screenplay dialogue timestamp sync.
8. **Timeline**: Synchronized multi-track horizontal timeline with audio scrub playhead, track locking, non-destructive overlap protection, and Undo/Redo.
9. **Shot List**: 26+ shot properties, Table / Card / Scene-wise / Timeline views, filtering, sorting, and one-click Send to Storyboard.
10. **Storyboard**: Image upload, built-in HTML5 Canvas Sketch Pad with rule-of-thirds guides, auto-pull from Shot List, Grid / Horizontal / Scene-wise views, and Fullscreen Presentation Mode.
11. **Production Manager**: 13 filmmaking departments across Kanban, List, Calendar, and Department Progress views.
12. **Asset Library**: Local file storage with previews, folders, tags, and bidirectional linking to Scenes, Characters, and Shots.
13. **AI Assistant (Optional)**: Pluggable backend adapters (None/Offline, Google Gemini, OpenAI-compatible, Local Ollama) with non-destructive draft review (Accept/Reject/Save to Notes; never overwrites screenplay).
14. **Export Center**: Story Bible PDF/DOCX/MD, Screenplay PDF/DOCX/Fountain/TXT, Shot List CSV/PDF, Storyboard PDF, Tasks CSV, Progress Report PDF, and **Portable Full-Project ZIP Backup & Restore**.
15. **Settings & Global Search (`Ctrl+K`)**: Dark Cinema / Archival Light theme, autosave controls, project FPS/aspect/font preferences, and secure local key configuration.

## Quick Windows Setup & Startup

### Prerequisites
- Python 3.12+ (tested on Python 3.14.5)
- Node.js 20+ (tested on Node v24.19.0)

### 1. First-Time Install (if setting up fresh)
```powershell
cd MITHRAMANDALI_STUDIO\backend
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\alembic upgrade head

cd ..\frontend
npm.cmd install
```

### 2. Run the Studio
Double-click `app\start_studio.bat` or run:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
```
- **Frontend**: `http://127.0.0.1:5173`
- **Backend API Docs**: `http://127.0.0.1:8000/docs`
- **Database**: `data\database\mithramandali_studio.db`
- **Project Media**: `data\projects\<project_slug>\`

### 3. Run Verification Suite
```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify_all.ps1
```

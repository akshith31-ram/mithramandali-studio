# Google Workspace Setup Guide — MITHRAMANDALI STUDIO

MITHRAMANDALI STUDIO works **100% offline and local-first** without any Google account or cloud dependency.  
Follow this guide only if you want to enable optional Google Workspace sync & tools (**Drive, Docs, Sheets, Calendar, Gmail, Tasks**).

---

## 1. Create a Google Cloud Project & Enable the Exact 6 APIs

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project (e.g., `Mithramandali-Studio-Local`).
2. Go to **APIs & Services -> Library** and enable these **exact 6 APIs**:
   1. **Google Drive API** (`drive.googleapis.com`) — file search, folders, uploads, view links
   2. **Google Docs API** (`docs.googleapis.com`) — script/story doc creation, reading & `batchUpdate`
   3. **Google Sheets API** (`sheets.googleapis.com`) — shot lists, budgets, tasks & `USER_ENTERED` edits
   4. **Google Calendar API** (`calendar-json.googleapis.com`) — shoot schedule, free/busy checks & event creation
   5. **Gmail API** (`gmail.googleapis.com`) — thread search, clean message reading, drafts & user-confirmed send
   6. **Google Tasks API** (`tasks.googleapis.com`) — task lists, open checklists & completion sync

> Tip: If an API is left disabled, **Settings -> Google Workspace -> Test Connection** will pinpoint which API failed and give you a direct enable link.

---

## 2. Configure the OAuth Consent Screen & Add Test Users (Avoid `403 access_denied`)

During local personal development, Google keeps new OAuth apps in **Testing** mode:

1. In Google Cloud Console, go to **Google Auth Platform -> Audience** (or **APIs & Services -> OAuth consent screen**).
2. Choose **External** (unless you own a Google Workspace organization domain where **Internal** applies) and fill in the required app name (`MITHRAMANDALI STUDIO`) and support email.
3. Under **Publishing status -> Testing**, click **+ Add users** under **Test users**.
4. Add the exact Google / Gmail email address(es) you will sign in with, and click **Save**.
5. If you skip Step 4, Google will block sign-in with **`Error 403: access_denied` ("App has not completed the Google verification process")**.

---

## 3. Create OAuth 2.0 Client Credentials & Exact Redirect URI

1. Go to **APIs & Services -> Credentials -> + Create Credentials -> OAuth client ID**.
2. Set **Application type** to **Web application**.
3. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173`
   - `http://localhost:8000`
4. Under **Authorized redirect URIs**, register this **exact** URI:
   ```text
   http://localhost:8000/api/google/oauth/callback
   ```
5. Click **Create** and copy your **Client ID** and **Client Secret**.

---

## 4. Add Credentials to MITHRAMANDALI STUDIO

Choose either method (never commit secrets to Git; `.env` and `data/database/*` are already gitignored):

### Option A: `.env` file (recommended)
Copy `.env.example` to `.env` inside `MITHRAMANDALI_STUDIO/`:
```env
GOOGLE_CLIENT_ID=your_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=http://localhost:8000/api/google/oauth/callback
FRONTEND_APP_URL=http://localhost:5173
```
Restart the backend server after saving `.env`.

### Option B: Local Settings UI
1. Open **Settings -> Google Workspace Integration Suite**.
2. Paste your **Google Client ID**, **Google Client Secret**, and verify the Redirect URI.
3. Toggle only the services you want initially (e.g., **Drive + Docs + Sheets** first; you can enable **Calendar / Gmail / Tasks** later using incremental OAuth scopes).
4. Click **Connect Google Account**, complete consent in Google, and then click **Test Connection** to verify live API health.

---

## 5. Built-In Safety Guarantees

- **No silent email sending**: Gmail drafts can be created freely, while actually sending via Gmail requires an explicit **Confirm & Execute** user action (`confirmed=true`).
- **Confirmation before destructive or overwrite actions**: Deleting Drive files, running `replaceAllText` edits on Docs, overwriting Sheet ranges, or inviting Calendar attendees prompts for explicit approval first.
- **No permanent cloud lock-in**: Your local SQLite database and media files under `data/` remain the primary source of truth.

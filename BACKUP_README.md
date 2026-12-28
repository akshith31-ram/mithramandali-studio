# Mithramandali Studio — Database Backup & Manual Restore Guide

## Where Automatic Backups Are Saved

Every time Mithramandali Studio starts, it creates a WAL-safe SQLite backup using Python's built-in `sqlite3.Connection.backup()` API.

- **Primary Local Backup Folder:**
  `C:\Users\akshi\Documents\MithramandaliStudio\db\backups\`
- **File Name Format:**
  `mithramandali_studio_YYYY-MM-DD_HH-MM-SS.db`
- **Retention:**
  Only the **latest 10** automatic `.db` backups are kept in each backup folder (older ones are deleted automatically).
- **Optional Second Backup Folder (e.g., USB Pen Drive):**
  You can configure an optional folder such as `E:\MithramandaliBackups` inside **Settings -> Appearance & Editor -> Local & USB Backup**.
  If the drive is disconnected when the app starts, the app will still open normally and show a calm notice that the backup was saved locally.

## What Is Included (and What Is NOT Included)

- **Included in `.db` backups:** All scripts, scenes, characters, world notes, beats, shot lists, storyboard records, timelines, production tasks, settings, and project data.
- **NOT included in `.db` backups:** Separate media files stored on disk (videos, audio recordings, images, storyboard artwork files, exports). Back up your `C:\Users\akshi\Documents\MithramandaliStudio\projects\` folder separately if you want a copy of those media files too.

## Manual Restore Steps

1. **Close Mithramandali Studio completely.**
2. **Open** `C:\Users\akshi\Documents\MithramandaliStudio\db\`.
3. **Rename or move** the old `mithramandali_studio.db` (for example, to `mithramandali_studio_old.db`) and **delete any leftover** `mithramandali_studio.db-wal` and `mithramandali_studio.db-shm` files.
4. **Copy** your chosen timestamped `.db` file from `backups\` (or from your USB backup folder) into `db\` and **rename it** to `mithramandali_studio.db`.
5. **Reopen Mithramandali Studio.**

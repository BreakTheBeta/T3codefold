# Threads from older T3 Code versions

On your first V2 launch, T3 Code automatically copies your V1 database (`state.sqlite`) to `statev2.sqlite` in the same data directory and migrates it. V1 and V2 stay independent afterward (changes in one do not sync to the other), while settings, attachments, and workspace files remain shared.

## What migrates

- **Included**: Thread metadata (title, project, provider/model, modes, branch/worktree, archive/settle/snooze/pin state, linked PR), user/assistant messages, timestamps, and supported attachments. On desktop, first launch also copies V1 stashed prompts, drafts, layout, and theme (browser cookies/caches do not carry over).
- **Not included**: Live provider sessions, old run records, checkpoints/diffs, tool activity, approvals, and proposed plan history.

## Upgrading from an earlier Fold build

Fold builds before 0.4.0 stored their V2 database under migration numbers that upstream T3 Code
now uses for other changes. On the first start of 0.4.0 or later, the server upgrades `statev2.sqlite`
in place before it opens it: threads, projects, pairings, and settings carry over with
the same IDs. In-flight background work from the old build is cancelled rather than replayed; start
it again if you still need it.

The original database is kept beside the new one as `statev2.fold-backup-<timestamp>.sqlite`.
The upgrade needs free disk space of about three times the database size while it runs (the backup
keeps one copy afterwards), and it can take a minute or more for multi-GB histories.

Stop every other T3 Code or Fold server that uses the same data directory first. If one is still
running, the server refuses to start with "Stop other T3 Code / Fold servers using this data
directory" and leaves the database unchanged.

An older Fold build cannot open an upgraded database. To go back, stop the server, then replace
`statev2.sqlite` with the backup file (removing any `statev2.sqlite-wal` and `statev2.sqlite-shm`
next to it) before starting the older build. Changes made since the upgrade are lost. Once the
upgraded database works for you, you can delete the backup.

## Continuing a migrated thread

Sending your first message starts a fresh provider session using the [portable handoff budget](./portable-handoffs.md). Omitted text remains saved in the thread and readable by the agent, though for long or critical threads it's worth restating key constraints—or starting a fresh thread with a short summary.

## Keeping a recovery copy

T3 Code does not have a whole-thread export command. Before a major server update, stop the server and back up your `userdata` directory (`~/.t3/userdata` by default, or `<base-dir>/userdata`).

If a migrated transcript is missing, inspect your backup read-only without pointing a server at it:

```sh
sqlite3 -readonly /path/to/recovery-copy/state.sqlite
```

```sql
-- List legacy threads
.headers on
.mode tabs
SELECT thread_id, title, updated_at
FROM projection_threads
ORDER BY updated_at DESC;

-- Print one transcript
SELECT role, text, created_at
FROM projection_thread_messages
WHERE thread_id = '<thread-id>'
  AND role IN ('user', 'assistant')
ORDER BY created_at, message_id;
```

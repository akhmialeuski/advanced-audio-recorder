# Recording sidecar

[Architecture](../architecture.md) › Recording sidecar

Each recording has a sidecar document, `recording.ext.markers.json`, kept by one shared `RecordingSidecarStore` (`src/sidecar/`). It holds the markers and chapters, the speaker roster, the recording's participant names, the written transcript outputs and their history. Recording, the player, auto chapters and transcription all use the same store, so they share one cache and one serialized write chain. The marker data model (`src/markers/`) belongs to neither subsystem.

A sidecar is an ordinary vault file handled through the Vault API. The store never goes past the vault to the raw adapter for a file the vault lists, so the index, other plugins' vault events and the user's trash preference see sidecar operations like any other file.

- **Read.** `Vault.cachedRead` after `Vault.getFileByPath`. The vault refreshes that cache on its own writes and on modify events for edits by sync or other programs. `Vault.read` would only close a millisecond window, because the store caches each document for the session and treats its cache as authoritative, which is what lets a marker edit and a transcript write share one document.
- **Write.** `Vault.modify` for a listed file, `Vault.create` for a new one. Not `Vault.process`, because every mutation is based on the cached document. If `create` is refused because the path was taken meanwhile, the store writes the file that is there, with one rule: a document built from nothing is never written over a file that appeared (sync delivering the sidecar of a just-arrived recording). It is dropped and the change is re-applied to that file's document. The same holds for a file found at the path before the write.
- **Move.** `Vault.rename`, not `FileManager.renameFile`: nothing links to a sidecar, so a link-updating rename would only scan the link graph. A file already at the destination is an orphan and goes to the trash.
- **Delete with its recording.** `FileManager.trashFile`, which follows **Deleted files** like the recording's own deletion, so restoring both restores markers and transcript data.
- **Emptied.** Trashed with `FileManager.trashFile`, so the last thing cleared can still be restored.
- **Before the index is built.** Early in startup `getFileByPath` can return null for an existing sidecar. Reads and writes then fall back to the adapter for that one file (exists, read, write, remove), so its markers are neither hidden nor replaced. Rename and delete do not: they answer vault events, which fire only for indexed files, and an unindexed sidecar is already carried along with its folder.

**Events it causes.** The store's rename fires the vault rename event, which the registrar's output-rename hook ignores (sidecar paths are skipped) and which re-indexes the recording at the new path. Its trash and delete fire the delete event that drops the recording from marker search. Create and modify re-index it. The re-index on rename matters when an orphan sat at the destination: trashing it drops the new path from search just before the moved sidecar arrives.

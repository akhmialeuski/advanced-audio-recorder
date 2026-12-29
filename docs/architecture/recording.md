# Recording pipeline

[Architecture](../architecture.md) › Recording pipeline

`RecordingManager` drives a recording. On start it acquires the input streams first, then resolves the format and bitrate against the audio those streams really produce, snapshots the session settings (format, mode, bitrate, auto-split) and picks one of two capture paths. On stop it drains and flushes the buffers, releases the devices, hands an immutable session snapshot to `RecordingSaveQueue` and is idle again at once. The queue runs one save at a time (FIFO): it finalizes and writes the files, inserts the embed links, persists live markers, ends the journal entry and fires the optional transcribe-on-save hook.

Streams come before the format and bitrate checks because what an encoder accepts depends on the sample rate and channel layout it is handed, which are only settled once the tracks are open. A settings edit made while the permission dialog was up would otherwise describe a different session. Both checks probe the real encoder, so a format or bitrate that would only fail after recording is replaced, with a notice, before the first sample. See [Bitrate guidance](../formats.md#bitrate-guidance).

```mermaid
sequenceDiagram
    actor User
    participant RM as RecordingManager
    participant Stream as AudioStreamHandler
    participant Cap as Capture path
    participant WQ as TrackWriteQueue
    participant SQ as RecordingSaveQueue
    participant Fin as RecordingFinalizer
    participant Vault as Vault
    participant Hook as onRecordingSaved

    User->>RM: Start/stop recording
    RM->>Stream: getAudioStreams(settings)
    Stream-->>RM: streams + track order
    RM->>RM: resolve format and bitrate against the encoder
    RM->>RM: snapshot session settings
    RM->>Cap: init capture

    alt WAV on desktop
        Cap->>Cap: PcmStreamRecorder (raw PCM)
    else MediaRecorder formats
        Cap->>Cap: MediaRecorder chunks (timeslice)
    end

    loop While recording
        Cap-->>WQ: buffer, flush .tmp segments (30 s, size, pause)
        Cap->>RM: maybe rotate auto-split part
    end

    User->>RM: Start/stop recording (stop)
    RM->>Cap: stop recorders
    RM->>WQ: drain and flush buffers
    RM->>SQ: enqueue session snapshot
    RM-->>User: idle, ready to record again
    SQ->>Fin: saveRecording (one save at a time)
    alt Offline format
        Fin->>Fin: re-encode (copy packets if codec matches)
    end
    Fin->>Vault: write final file(s)
    Fin->>Vault: insert embed link(s)
    Fin-->>SQ: save result (paths + note)
    SQ->>Hook: onRecordingSaved (transcribe-on-save?)
```

- **Two capture paths.** WAV on desktop uses `PcmStreamRecorder`, which captures raw PCM and streams it to disk, and a save puts a WAV header in front of it. This handles long recordings reliably. Every other format (and WAV on mobile) uses `MediaRecorder` with a chunk timeslice. See [Formats](../formats.md).
- **The declared width is the delivered width.** A WAV header takes its channel count from the track's settings, and Chromium calls the track of a stereo microphone mono under voice processing while its source still delivers two channels. The capture worklet therefore asks for an `explicit` channel count, so the browser hands it exactly what the header will say.
- **Buffering.** `TrackWriteQueue` serializes per-track writes. Chunks go to `.tmp` segment files, which the crash-recovery journal tracks, once they waited `SEGMENT_FLUSH_INTERVAL_MS` (30 seconds), reach the size threshold or the recording is paused. The time is checked as chunks arrive, not by a timer, which a hidden window slows down. Every flush writes a new file and never the earlier audio again, so its cost does not grow with the recording and a sync client uploads each piece once. The folder is fixed at the start of the session. On platforms that `suspendsInBackground` (mobile), `obsidian/appBackground` also has `RecordingManager.secureForBackground` write what is buffered as the app leaves the screen, and ask the recorders for their pending data, which is written as it arrives, without stopping them. On return `checkAfterBackground` looks for a capture track that ended unheard. Where `maxPartBytes` is set (50 MB on mobile), a stream that reaches it, on disk or not, ends its part by the rotation below, since a part is encoded from memory. A finished part whose write failed is tried again on the same 30-second clock.
- **Auto-split rotation.** With auto-split on (desktop, not for a merged multi-track session), `PartRotationController` finalizes a part at each boundary while recording continues: WAV is split sample-exactly, compressed formats restart the recorder. A compressed part that cannot be saved stays a stream of its own (`RecordingTarget.unsavedStreams`): the next boundary or the stop saves it first, as its own part, and never joins it with the audio after it. See [Splitting](../splitting.md).
- **Finalization.** `RecordingFinalizer` writes the final files and reports the status-bar stages (`Saving > Flushing buffers > Assembling audio > Writing file > Cleaning up > Saved`). Offline formats are re-encoded here (`segmentTranscoding`). Packets are copied when the codec already matches.
- **A file is written from pieces.** Where the bytes need no transcoding (WAV from PCM, a container in the recorder's own format, a PCM mix, the same three in recovery) `recording/assembledFile` appends them to `<name>.<ext>-aar<device>-saving.tmp` in the target folder, compares the size on disk with what was written, and renames the file into place. Memory does not hold the file. Pieces below 8 MB wait until they make an append of that size and are joined for it, which holds them twice: under 32 MB. A piece of 8 MB or more is written by itself, after what waited, so it adds its own size to under 16 MB. Segments that hold no sample make no file, whatever their format. The WAV header comes first, so `wavPiecesFromPcmSegmentFiles` and `mixPcmTracksToWav` measure all segments before they yield it and refuse a file past the 4 GB ceiling before anything is written. The segments are removed only after the rename. The temporary name is not a hidden one, because Obsidian indexes no dot files: the rename moves the index entry, so the `TFile` is there when the embed link is built. Vault listeners see `create` for the `.tmp` and then `rename`, and `EnhancedPlayerRegistrar` takes no such rename for a recording the user moved. Transcoded output still goes through `createBinary`, since the encoder hands it over whole.
- **Background saves.** Each save gets its own `RecordingFinalizer` and `TrackWriteQueue` on the snapshot's session, so a new capture cannot change the format, journal entry or progress of a running save. Saves run one at a time because decoding a long recording to encode or mix it expands it to full PCM in memory. Buffers are flushed before the hand-over, so a waiting save has all its audio on disk and in its journal entry. On unload waiting saves are dropped with their entries intact for the next launch. The status bar shows the queue's state below a live recording or quick note.
- **Multi-track output.** `Single file` mixes the tracks into one file. `Multiple files` saves each track separately, named after its source/device (plus the track number when tracks share a device). Mixing (`StreamingMixer`, `mixMath`) runs in bounded memory: it measures the tracks, resamples to the fastest rate present, applies each track's level and pan, and scales the sum onto the output range. See [Multi-track recording](../multi-track-recording.md).
- **Transcribe-on-save.** With `Transcribe after recording` on, the hook transcribes only the first saved file: a multi-track session records the same audio per track, and an auto-split session would otherwise send one request per part. See [Transcribe after recording](../use-cases/transcribe-after-recording.md).

## Crash recovery

While a recording is active or its save has not finished, on either platform, `SessionJournal` records what is already on disk in `recording-journal.json` in the plugin folder. Several sessions can be open at once (the one capturing and every one still saving), and each write names its session. After a crash, power loss, an unload or a quit mid-recording, or a mobile OS closing the app, the next launch collects the surviving sessions and offers a choice through `RecoveryService` and a modal.

Each entry carries a **capture mode**, decided once at session start, because the two pipelines leave different things behind:

- `stream`: raw mid-stream segments that only mean something with the journal listing them. Recovery reassembles them. Its part files are auto-split output it never touches.
- `rotation` (platforms with `maxPartBytes`): the platform cut the recording, so the part files are pieces _of_ the interrupted recording. Recovery hands them back as they are and reassembles the segments after them. Discard deletes both.

```mermaid
flowchart TD
    REC[Recording active] --> JRN[SessionJournal writes<br/>recording-journal.json:<br/>capture mode, recorded length,<br/>segments + parts per track]
    JRN --> CRASH[Crash / power loss / quit /<br/>plugin unload / mobile OS<br/>closes the app]
    CRASH --> LAUNCH[Next launch:<br/>onLayoutReady]
    LAUNCH --> COLLECT[collectRecoverableSessions:<br/>read the journal or its backup,<br/>find segments no entry names,<br/>withhold open and foreign sessions,<br/>prune missing files]
    COLLECT --> ANY{Any recoverable<br/>files?}
    ANY -->|No| NONE[Self-clear silently]
    ANY -->|Yes| MODAL[Recovery modal]

    MODAL --> RECOVER[Recover audio:<br/>reassemble segments, no re-encode;<br/>merge the tracks as a stop would;<br/>keep rotation parts as they are]
    MODAL --> DISCARD[Discard:<br/>delete temp segments,<br/>and rotation parts with them]
    MODAL --> LATER[Decide later:<br/>prompt again next launch]
```

- **What can be recovered.** Everything flushed to disk. Audio buffered since the last flush cannot: up to 30 seconds, plus up to one MediaRecorder timeslice (5 seconds) for compressed formats. A quit writes it out first (see [Plugin lifecycle](lifecycle.md)), and so does a phone app leaving the screen. Tracks are never transcoded on the way back: a raw reassembled container (or a WAV for PCM sessions) is the safest artifact a truncated stream can give.
- **A merging session is merged again.** The journal stores `mergedFileBaseName` (only on a `stream` session that merges), `mergedTrackCount` and `alignTrackLevels`, beside each track's `gainDb` and `pan`. `recoverSession` runs the recovered files through the same `mergeAudioTracks` as `RecordingFinalizer`, with placement and format from `recording/mergeOutput`. A PCM session is mixed from its segments by the bounded-memory `streamMixToWav` before they are removed. A mix past the WAV size ceiling is reported as a failed merge. Raw tracks stay beside the merged file. A failed merge, or fewer tracks than `mergedTrackCount`, is reported and leaves one file per track. Sessions with a failed track, `rotation` sessions and journals written before these fields are not merged.
- **Pruning self-clears.** `collectRecoverableSessions` drops segments, parts, tracks and sessions whose files are gone and persists the result, so a crash before the first flush never prompts and stale entries do not accumulate. A journal written by a newer plugin version is left alone, so a downgrade never destroys data it cannot read, and one that cannot be read at all leaves everything for the next launch.
- **The journal has a backup.** `utils/jsonBackup` writes `recording-journal.json.bak` after every good write, by the same rule as `data.json`, and a missing or damaged journal is read from it. A backup that cannot be read at that moment leaves everything for the next launch. When both are damaged the journal is deleted and the segments are found by name.
- **Segments name themselves.** `recording/segmentFiles` puts the device tag, the session start and, for PCM, the sample layout into every segment's name. `recording/orphanedSegments` looks through the vault for such names, adds the ones the journal misses to their session and builds a session from the rest. Only names of this format count, so no other `.tmp` file is ever offered.
- **Unfinished files are removed, not offered.** A crash while a file was written leaves its `-saving.tmp` file and all of its segments. `collectRecoverableSessions` first calls `removeAbandonedAssemblies`, which deletes the ones of this device that this window is not writing (the list is kept on the window, because a save outlives the plugin being turned off or updated), and those of another device after `ABANDONED_AFTER_MS`.
- **A renamed folder is followed.** Segments are kept by full path, so `RecordingManager.followRename` answers every vault `rename`: it moves the paths in the tracks being recorded, in the saves still waiting or running, in the journal's open sessions, and the note that gets the links. The path of a final file is chosen when its audio is ready to be written, `followAssemblyRename` moves both paths of a file that is being written, `measureSegments` answers each segment's path as the list has it at that moment, and the paths of the saved files are read from the track's own list, so a rename during a long encode, a long write or between two tracks is followed too.
- **Recordings in progress are withheld.** A session this window has open is never offered. One stamped with another device's tag, whether its journal or its files arrived by sync, is offered only once it has been quiet for `ABANDONED_AFTER_MS` (a week): until then that device may still be recording it.
- **One stream, one file.** Auto-split starts a new recorder stream, with its own header, for every part. When a crash leaves segments of several streams under one track, each becomes a track of its own.
- **MediaRecorder header rule.** A compressed track plays only from its first segment, which carries the container header. Without it the track is marked discard-only.
- **Recover / Discard / Decide later.** Recover and Discard are buttons of each session, because a leftover of a saved recording and an unfinished one can be listed together. Recover reassembles segments, removes the consumed temp files and names the rotation parts it kept (they already carry their final names). Discard deletes temp segments, plus part files of a `rotation` session (never of a `stream` one). A session with files left after its answer keeps its row, which shows what is left. Decide later leaves every session not answered yet for the next launch. See [Crash recovery](../recording.md#crash-recovery).

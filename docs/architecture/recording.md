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
        Cap-->>WQ: buffer + flush .tmp segments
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

- **Two capture paths.** WAV on desktop uses `PcmStreamRecorder`, which captures raw PCM and streams it to disk, assembling a WAV on save. This handles long recordings reliably. Every other format (and WAV on mobile) uses `MediaRecorder` with a chunk timeslice. See [Formats](../formats.md).
- **Buffering.** `TrackWriteQueue` serializes per-track writes. Chunks accumulate to a flush threshold and go to `.tmp` segment files, which the crash-recovery journal tracks.
- **Auto-split rotation.** With auto-split on (desktop, not for a merged multi-track session), `PartRotationController` finalizes a part at each boundary while recording continues: WAV is split sample-exactly, compressed formats restart the recorder. See [Splitting](../splitting.md).
- **Finalization.** `RecordingFinalizer` writes the final files and reports the status-bar stages (`Saving > Flushing buffers > Assembling audio > Writing file > Cleaning up > Saved`). Offline formats are re-encoded here. Packets are copied when the codec already matches.
- **Background saves.** Each save gets its own `RecordingFinalizer` and `TrackWriteQueue` on the snapshot's session, so a new capture cannot change the format, journal entry or progress of a running save. Saves run one at a time because decoding and mixing a long recording expands it to full PCM in memory. Buffers are flushed before the hand-over, so a waiting save has all its audio on disk and in its journal entry. On unload waiting saves are dropped with their entries intact for the next launch. The status bar shows the queue's state below a live recording or quick note.
- **Multi-track output.** `Single file` mixes the tracks into one file. `Multiple files` saves each track separately, named after its source/device (plus the track number when tracks share a device). Mixing (`StreamingMixer`, `mixMath`) runs in bounded memory: it measures the tracks, resamples to the fastest rate present, applies each track's level and pan, and scales the sum onto the output range. See [Multi-track recording](../multi-track-recording.md).
- **Transcribe-on-save.** With `Transcribe after recording` on, the hook transcribes only the first saved file: a multi-track session records the same audio per track, and an auto-split session would otherwise send one request per part. See [Transcribe after recording](../use-cases/transcribe-after-recording.md).

## Crash recovery

While a recording is active or its save has not finished, on either platform, `SessionJournal` records what is already on disk in `recording-journal.json` in the plugin folder. Several sessions can be open at once (the one capturing and every one still saving), and each write names its session. After a crash, power loss, an unload mid-recording, or a mobile OS closing the app, the next launch collects the surviving sessions and offers a choice through `RecoveryService` and a modal.

Each entry carries a **capture mode**, decided once at session start, because the two pipelines leave different things behind:

- `stream`: raw mid-stream segments that only mean something with the journal listing them. Recovery reassembles them. Its part files are auto-split output it never touches.
- `rotation` (platforms without `midStreamSegmentFlush`): every flush is a whole part, so the part files _are_ the interrupted recording. Recovery hands them back as they are. Discard deletes them.

```mermaid
flowchart TD
    REC[Recording active] --> JRN[SessionJournal writes<br/>recording-journal.json:<br/>capture mode, recorded length,<br/>segments + parts per track]
    JRN --> CRASH[Crash / power loss / plugin unload /<br/>mobile OS closes the app]
    CRASH --> LAUNCH[Next launch:<br/>onLayoutReady]
    LAUNCH --> COLLECT[collectRecoverableSessions:<br/>prune missing segments and parts,<br/>delete corrupt journal,<br/>skip newer-version journal]
    COLLECT --> ANY{Any recoverable<br/>files?}
    ANY -->|No| NONE[Self-clear silently]
    ANY -->|Yes| MODAL[Recovery modal]

    MODAL --> RECOVER[Recover audio:<br/>reassemble segments, no re-encode;<br/>merge the tracks as a stop would;<br/>keep rotation parts as they are]
    MODAL --> DISCARD[Discard:<br/>delete temp segments,<br/>and rotation parts with them]
    MODAL --> LATER[Decide later:<br/>prompt again next launch]
```

- **What can be recovered.** Everything flushed to disk. Audio still buffered below the flush threshold at the crash cannot. Tracks are never transcoded on the way back: a raw reassembled container (or a WAV for PCM sessions) is the safest artifact a truncated stream can give.
- **A merging session is merged again.** The journal stores `mergedFileBaseName` (only on a `stream` session that merges), `mergedTrackCount` and `alignTrackLevels`, beside each track's `gainDb` and `pan`. `recoverSession` runs the recovered files through the same `mergeAudioTracks` as `RecordingFinalizer`, with placement and format from `recording/mergeOutput`. A PCM session is mixed from its segments by the bounded-memory `streamMixToWav` before they are removed. A mix past the WAV size ceiling is reported as a failed merge. Raw tracks stay beside the merged file. A failed merge, or fewer tracks than `mergedTrackCount`, is reported and leaves one file per track. Sessions with a failed track, `rotation` sessions and journals written before these fields are not merged.
- **Pruning self-clears.** `collectRecoverableSessions` drops segments, parts, tracks and sessions whose files are gone and persists the result, so a crash before the first flush never prompts and stale entries do not accumulate. A corrupt journal is deleted. A journal written by a newer plugin version is left alone, so a downgrade never destroys data it cannot read.
- **MediaRecorder header rule.** A compressed track plays only from its first segment, which carries the container header. Without it the track is marked discard-only.
- **Recover / Discard / Decide later.** Recover reassembles segments, removes the consumed temp files and names the rotation parts it kept (they already carry their final names). Discard deletes temp segments, plus part files of a `rotation` session (never of a `stream` one). Decide later leaves everything for the next launch. See [Crash recovery](../recording.md#crash-recovery).

# Player and media

[Architecture](../architecture.md) › Player and media

## Enhanced player takeover

`EnhancedPlayerRegistrar` alone decides whether an embedded audio file gets the enhanced `AudioPlayer` or Obsidian's native embed. It registers a custom embed creator in Obsidian's internal embed registry (with a Markdown post-processor as a Reading-view fallback), classifies each file by probing its content, and upgrades open views once a file proves audio-only. `AudioPlayer` is a thin coordinator over `SeekController` (seeking, timecode math), `WaveformController` (peak decode and cache), `PlayerMarkerController` (bookmark/chapter edits), `DurationProbe` (metadata-only duration read), `MediaEmbedShell` (the embed DOM) and the views `PlayerControlsView`, `WaveformCanvas` and `MarkerListView`.

```mermaid
flowchart TD
    EMBED[Obsidian renders an embed] --> ON{Enhanced player<br/>enabled?}
    ON -->|No| NATIVE[Return native embed]
    ON -->|Yes| KIND{Media kind<br/>already probed?}

    KIND -->|Audio-only| ENH[Build enhanced AudioPlayer]
    KIND -->|Video / undecodable| NATIVE
    KIND -->|Not probed yet| PROBE[Render native now<br/>+ probe content in background]

    PROBE --> RESULT{Probe result}
    RESULT -->|Audio-only| RERENDER[Re-render the embedding note<br/>to upgrade to enhanced]
    RESULT -->|Video / undecodable| KEEP[Keep native embed]
    RERENDER --> ENH

    ENH --> WAVE{Show waveform?}
    WAVE -->|Yes| PEAKS[Decode lazily, progressive,<br/>cached per file revision<br/>fallback to plain bar if huge]
    WAVE -->|No| BAR[Plain seekable bar, no decode]
    ENH --> SIDE[Load markers sidecar<br/>recording.ext.markers.json]
```

- **Content, not extension.** The media kind comes from probing the file, cached per path and persisted in the plugin folder (`MediaKindStore`), so an audio-only `.mp4`/`.webm` gets the enhanced player, a file with a video track keeps the native one, and the probe never repeats across sessions. The probe asks mediabunny for the container's tracks over the resource URL (range reads, never retried) and accepts "audio-only" only for a type `canPlayType` recognises. Otherwise it falls back to loading metadata into a detached `<video>`, whose four-second timeout yields an unpersisted guess. See [Audio player](../audio-player.md#audio-video-and-unsupported-files).
- **Both view modes stay consistent.** Returning the native embed unwrapped keeps Live Preview and Reading view in step. Turning the enhanced player on or off re-renders every open note and board (a Canvas card builds its player through the same registry), because it changes what each embed is, and so does enabling or disabling the plugin while they are open. Every other player setting reaches open players in place through `AudioPlayerRegistry.applySettings()`, which rebuilds each player's controls without re-rendering the note or interrupting playback.
- **Cheap waveforms.** Peaks are computed once per file revision, decoded lazily and progressively as the player scrolls into view, and replaced by a plain (still seekable) bar above a safety size or when decoding fails. `Show waveform` off skips decoding.
- **Markers live in a sidecar** (`recording.ext.markers.json`), moved and trashed with the recording through the Vault API (see [Recording sidecar](sidecar.md)). Editable in Live Preview, read-only in Reading view. See [Markers and chapters](../audio-player.md#markers-and-chapters).
- **Timecode links play from the offset in both modes.** A document-level click handler intercepts `#t=` links to audio files, resolving them from the rendered `a.internal-link` in Reading view and from the editor source in Live Preview (CodeMirror renders no attribute). It seeks an on-screen embed in place when there is one, otherwise plays through note-independent `DetachedPlayback` shown in the status bar.
- **One audio element and one command set per file.** The embedded player, the status-bar controls and `DetachedPlayback` all drive the one element `AudioPlayerRegistry` keys per file, and every play, pause, stop, skip, mute, volume and seek goes through `src/player/playbackCommands.ts`. This is what stops surfaces drifting apart (playback running while an embed still reads `0:00`). Mocked unit tests hid exactly that drift, so **a change to any playback surface must add a real integration test** driving the actual `AudioPlayer` against a real registry, as in `tests/integration/PlaybackSync.test.ts`.
- **The speaker preview is the one exception.** `SpeakerPreviewPlayer` (the rename dialog's "play where this speaker first talks") owns its own element, so a short excerpt neither hijacks the embed behind the dialog nor appears in the status-bar transport. It still uses `playbackCommands` and is disposed with the dialog.
- **Live voice boost.** `LiveVoiceBoost` renders the same three stages the offline cleanup writes into `...-processed.wav`, with values from the same `cleanup/audioDsp` configuration, as Web Audio nodes between the shared element and the output. The graph belongs to the registry, not a player: an element can be routed into an audio graph only once in its life while players are rebuilt on every render. It is built on first engage and rewired by every toggle. The untouched path is a straight wire to the destination. One realtime `AudioContext` serves every element and is closed when the registry is cleared. See [Voice boost](../audio-player.md#voice-boost).

## Reading how long a recording is

Many features need a file's length (the cost estimate, chapter bounds, the cleanup size guard, the seek bar). Three readers are tried in increasing cost:

1. **Container headers** through mediabunny (`src/utils/AudioFileAnalyzer.ts`): parses structure, not samples, and settles most files.
2. **The browser** (`src/utils/mediaDuration.ts`): loads metadata into a detached element and, if that reports nothing usable, seeks far past the end so the engine reads to the last packet and announces the real length.
3. **A full `decodeAudioData`**, only when the container did not parse at all (sample rate and channels exist nowhere else), bounded by the platform's decode ceiling. If the container parsed and the browser still had no answer, the length stays unknown: the element and `decodeAudioData` are the same engine, so decoding would expand the whole file to PCM to get the same "no".

The order matters because a streaming recorder stamps no length into an unfinished segment, so the plugin's own (and longest) recordings are exactly those the headers cannot answer. Decoding them would put gigabytes of PCM behind the cheapest question, every time a transcribe dialog opens. The player's `DurationProbe` uses the same far-seek manoeuvre and shares its constant and its "usable answer" rule: `Infinity` before the seek and a finite zero after load both mean "not yet".

The chain is written once and parameterized by the source: a caller holding bytes (the transcribe dialog) passes a blob. A caller holding a vault file passes the resource URL, which serves ranges. Bytes are read only when the container did not parse, the only case a decode can add anything.

An unknown length is `null`, never `0`: unknown is neither free to transcribe nor under every ceiling. `ProbedAudioMetadata.durationSeconds` is nullable so every reader decides what to do without a length. `isKnownLongerThan` lets ceiling guards decline rather than treat unknown as short. `usableSeconds` turns each reader's own way of saying "nothing read" into the same `null`.

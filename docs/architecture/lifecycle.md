# Plugin lifecycle

[Architecture](../architecture.md) › Plugin lifecycle

`onload()` runs once when the plugin is enabled. It loads settings (with backup restore), builds the managers, registers commands and UI, and defers the release-notes announcement and the crash-recovery check until the workspace is ready, so plugin load is never delayed. Each object hands its release to `releaseOnUnload` where it is built, and Obsidian runs the releases when it unloads the plugin.

```mermaid
flowchart TD
    START([onload]) --> LS[loadSettings: read data.json,<br/>restore from backup, write backup]
    LS --> EW[Create encoding Web Worker client]
    EW --> JR[Create SessionJournal + RecordingSidecarStore]
    JR --> MGR[Build RecordingSurfaces, RecordingManager<br/>+ QuickNoteController]
    MGR --> TAB[Add settings tab]
    TAB --> CMDS[Register commands]
    CMDS --> RIB[Add ribbon microphone icon,<br/>and the quick note button when on]
    RIB --> SBAR[Set up status bar + live-stats interval]
    SBAR --> CTX[Register context menu]
    CTX --> PLR[Build + register EnhancedPlayerRegistrar]
    PLR --> READY[workspace.onLayoutReady]
    READY --> ASIDE{Found settings<br/>to ask about?}
    ASIDE -->|Yes| ASK[askAboutSetAsideSettings:<br/>wait for the answer]
    ASK --> NOTES
    ASIDE -->|No| NOTES[announceReleaseNotes:<br/>release notes dialog after an update]
    NOTES --> RECCHK[checkForInterruptedSessions:<br/>recovery modal if any]

    UNLOAD([unload]) --> C1[EnhancedPlayerRegistrar.dispose:<br/>restore native embeds]
    C1 --> C2[Stop the transcription queue,<br/>then write it to disk]
    C2 --> C2B[RecordingsBase.release:<br/>empty the open recordings lists]
    C2B --> C3[QuickNoteController.cancel:<br/>close the microphone, drop the run]
    C3 --> C4[RecordingManager.cleanup]
    C4 --> C5[RecordingSurfaces: hide the banner<br/>and the quick note's notice]
    C5 --> C6[Cancel paid runs and voice listening,<br/>then terminate the encoding worker]
    C6 --> C7([onunload])

    QUIT([workspace quit]) --> Q1[RecordingManager.secureForQuit:<br/>stop the recorders, flush, journal]
    QUIT --> Q2[Save typed settings text,<br/>wait for running saves]
    QUIT --> Q3[Write the transcription queue]
```

- **Settings load first**, because every manager gets a live `settings` reference. The load can restore from `settings.backup.json` and even block saving when the stored file is unreadable (see [Settings](settings.md#load-and-backup)).
- **Streaming conversions run in a Web Worker** when the build injected its source, and fall back to the main thread otherwise.
- **Voices are listened to in a second Web Worker**, which exists only while a listening runs. **Rename speakers** starts it when it opens with **Remember voices** on and both files in place, and a transcription starts it before writing its result with **Recognize speakers after transcription** on: `VoiceMemory` reads the ONNX Runtime WebAssembly and the voice model from the plugin folder and hands them to the worker (`src/voices/voiceWorker.ts`, whose source the build carries in `main.js`). Both files are third-party, added by the user, and accepted by their SHA-256 alone. The worker is terminated when the listening ends, when the dialog closes without names applied, when the transcription is cancelled, and by the unload token.
- **The audio engine ships once and runs on first use.** mediabunny with its FLAC and MP3 encoders is carried in `main.js` as one classic script that is not compiled at load. The first caller of `loadAudioEngine()` (`src/audio/audioEngine.ts`) runs it from a Blob URL through a script element, as Obsidian loads Prism and Mermaid. The encoding worker runs the same script before its own code. The production build fails if engine code leaks into the plugin bundle or the worker, which keeps a second copy out.
- **Commands come from the action registry**, which resolves each command's context afresh on every palette check and hides a command whose context does not resolve. No default hotkeys are assigned. The command families are listed in [Actions](actions.md#families-and-their-commands).
- **What an update changed is announced once**, from the layout-ready callback and before the recovery check, because both can open a dialog and a lost recording must be answered first. The version is recorded whether or not the dialog opens. A config that has announced nothing yet records the running version silently, so neither a first install nor the upgrade into the first build with this dialog shows the whole history. See [After an update](../getting-started.md#after-an-update).
- **The question about found settings comes before all of it.** The release notes, the recovery of interrupted recordings and the placing of the recording panel wait for the answer, and so does the settings tab that `onUserEnable()` opens, which would come up in front of the dialog. See [Settings](settings.md#load-and-backup).
- **Recovery runs after layout is ready**, never during load, and its failures are caught and logged.
- **The unload order is the load order reversed.** Obsidian unloads the child components, runs everything registered on the plugin from the last registration to the first, and calls `onunload()` after that. So the encoding worker, built first, is terminated last. A save still converting at that moment loses its request and converts again on the main thread. The queue is stopped before it is written, and a queue that was never read from the disk is not written at all. A load that threw releases exactly what it had built. A release that throws is logged and the rest still run.
- **Closing Obsidian is not an unload.** Obsidian only sends `quit`, with a list of tasks it waits for. `finishBeforeQuit` (`src/obsidian/quitTasks.ts`) asks every source with possibly unwritten state and adds a task only when something is pending, because Obsidian tells the user that a plugin holds it up. A task that fails is logged, and one that takes longer than `QUIT_TASK_TIMEOUT_MS` is given up. A recording in progress is written to its segments and stays in the journal, not saved, because mixing and encoding can take minutes. The event is best effort and mobile systems do not send it when they close the app, so nothing relies on it alone: there `watchAppBackground` (`src/obsidian/appBackground.ts`) has the recorder write out what it captured as the app leaves the screen.
- **Nothing starts after an unload.** The first release marks the plugin unloaded, and work in flight checks that mark before it touches the UI. `onload()` stops after its only `await`, the settings load, when the plugin was unloaded meanwhile. Work put off until the layout is ready goes through `onLayoutReadyWhileLoaded`, because Obsidian has no way to take such a callback back. A recording whose start still waits for the microphone gives it back as soon as access is granted, and says nothing.
- **Nothing is saved after an unload.** Another instance of the plugin may own `data.json` and the queue file by then, so a dialog left open changes only the old instance's memory. A write already under way finishes.
- **Voices still to be learned are dropped.** Names applied while the listening runs are learned when it ends. An unload, an undo of the rename, or forgetting everyone calls that off, and nothing is shown or written for it. What the same recording taught under names since changed was already forgotten at the apply.
- **Paid runs end with the plugin.** One cancellation, pulled on unload, is joined into every transcription, chapter generation, structuring and top-up of failed parts, and into every listening to voices. A run started from a dialog left open is refused, and a minimized dialog does not come back for a run the unload ended.
- **Unload restores Obsidian's native embeds first** and re-renders the open notes and boards, which would keep the plugin's players without anything behind them, then flushes recording buffers best-effort. The crash-recovery journal is deliberately _not_ ended on unload: an unload mid-recording is exactly what the next launch should offer to recover.

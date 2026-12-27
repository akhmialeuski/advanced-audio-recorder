# Architecture

A technical map of **Advanced Audio Recorder** for contributors and curious power users: how the plugin loads, how a recording flows from microphone to file, how transcription and the player work, and how recovery and settings backup protect your data. To _use_ the plugin, start with [Getting started](getting-started.md) and the [Features overview](features.md).

Everything here is verified against `src/`. The plugin runs on **desktop and mobile** (Obsidian `1.14.4+`). Platform differences are decided in one layer, `src/platform/`: `platformKind.ts` detects the platform and `capabilities.ts` answers "is this feature available here?" and "which limit applies?". Feature code branches on named capabilities (multi-track capture, device selection, PCM WAV capture, mid-stream segment flushing, local transcription, memory ceilings), never on the platform. Device-bound settings (input device ids, channel layouts) live under a `perPlatform` branch of `data.json`, so a vault synced between a desktop and a phone never mixes their hardware.

## Pages

| Page                                                    | What it covers                                                                      |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [Plugin lifecycle](architecture/lifecycle.md)           | `onload`/`onunload`, the audio engine, what runs after the layout is ready          |
| [Actions](architecture/actions.md)                      | One action registry behind the palette, menus, command line and recording panel     |
| [Recording pipeline](architecture/recording.md)         | Capture paths, buffering, auto-split, background saves, crash recovery              |
| [Transcription pipeline](architecture/transcription.md) | Audio preparation, engines, stitching, diarization, top-up of failed parts          |
| [Player and media](architecture/player.md)              | Enhanced player takeover, waveforms, live voice boost, reading a recording's length |
| [Recording sidecar](architecture/sidecar.md)            | The per-recording `.markers.json` document and how it moves with the recording      |
| [Settings](architecture/settings.md)                    | Load and backup, the settings tab as definitions, profiles, presets, engines        |
| [API keys and the keychain](architecture/api-keys.md)   | How keys live in Obsidian's keychain and migrate out of `data.json`                 |
| [Interface and styling](architecture/ui-and-styling.md) | Shared UI components, stylesheet tokens, reduced motion                             |
| [Module map](architecture/module-map.md)                | Where each concern lives under `src/`, and the no-cycles rule                       |

## System overview

The entry point (`src/main.ts`) builds a few long-lived managers and registers them with Obsidian. Each subsystem owns one concern.

```mermaid
flowchart TB
    subgraph Host["Obsidian host"]
        WS[Workspace and embeds]
        VAULT[Vault file system]
        CMD[Command palette / Hotkeys / CLI]
    end

    subgraph Entry["Plugin entry (main.ts)"]
        PLUGIN[AudioRecorderPlugin]
    end

    subgraph Rec["Recording subsystem"]
        RM[RecordingManager]
        FIN[RecordingFinalizer]
        ROT[PartRotationController]
        JRN[SessionJournal]
        REC[RecoveryService]
    end

    subgraph Play["Player subsystem"]
        REG[EnhancedPlayerRegistrar]
        PLY[AudioPlayer]
        MKS[MediaKindStore]
    end

    subgraph Mark["Recording sidecar domain"]
        MRK[RecordingSidecarStore]
    end

    subgraph Act["Action registry"]
        ACT[File + recording actions]
    end

    subgraph Tr["Transcription subsystem"]
        TS[TranscriptionService]
        PROV[Providers]
        LLM[LLM post-process]
    end

    subgraph QN["Quick notes"]
        QNC[QuickNoteController]
    end

    subgraph Voi["Speaker memory"]
        VM[VoiceMemory]
        VW[Voice worker:<br/>ONNX Runtime + model]
        VS[speaker-voices.json]
    end

    subgraph Clean["Cleanup subsystem"]
        CSVC[AudioProcessingService]
    end

    subgraph Set["Settings"]
        ST[SettingsTab + sections]
        DATA[data.json + settings.backup.json]
    end

    subgraph UI["UI surfaces"]
        SURF[RecordingSurfaces]
        SB[Status bar]
        RIB[Ribbon icon]
        BAN[Recording banner]
        CTX[Context menu]
        MOD[Modals]
        RSM[Rename speakers dialog]
    end

    CMD --> ACT
    PLUGIN --> RM
    PLUGIN --> REG
    PLUGIN --> ST
    PLUGIN --> CTX
    PLUGIN --> SURF
    PLUGIN --> QNC

    SURF --> SB
    SURF --> RIB
    SURF --> BAN

    RM --> FIN
    RM --> ROT
    RM --> JRN
    RM --> MRK
    JRN --> REC
    RM --> VAULT

    REG --> PLY
    REG --> MKS
    PLY --> MRK
    REG --> WS

    CTX --> ACT
    ACT --> TS
    ACT --> CSVC
    QNC --> TS
    TS --> PROV
    TS --> LLM
    TS --> VAULT
    TS --> VM

    PLUGIN --> VM
    ACT --> RSM
    RSM --> VM
    RSM --> MRK
    VM --> VW
    VM --> VS

    ST --> DATA
```

What to notice:

- **The plugin object is a thin coordinator.** `main.ts` builds the managers, wires their callbacks and forwards UI events. The work lives in the subsystem classes.
- **One `RecordingSidecarStore` is shared** by recording (markers captured live), the player (reads and edits them), auto chapters and transcription (speaker roster, participant names, written outputs), so they share one cache and one serialized write chain. The marker model is its own domain (`src/markers/`). Persistence is in `src/sidecar/`. See [Recording sidecar](architecture/sidecar.md).
- **Speaker memory runs third-party code the plugin does not ship.** The voice worker executes the ONNX Runtime from a file the user adds to the plugin folder, accepted only by its SHA-256. What it learns goes to `speaker-voices.json`, not to `data.json`. See [Plugin lifecycle](architecture/lifecycle.md) and [Recognizing voices](transcription-speakers.md#recognizing-voices).
- **Every action is defined once**, in a family under `src/actions/`, and reaches every surface from there. See [Actions](architecture/actions.md).
- **Settings persist to `data.json`** with an automatic `settings.backup.json`. See [Settings](architecture/settings.md).

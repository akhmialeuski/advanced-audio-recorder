# Advanced Audio Recorder - Documentation

**Advanced Audio Recorder** is an [Obsidian](https://obsidian.md) plugin that turns your vault into a full-featured voice recorder, dictation tool, and meeting recorder. Record audio straight into a note, capture several microphones at once, save in any of eight formats, convert and split files, play recordings back in an enhanced waveform player with markers and chapters, clean up noisy audio on demand, and transcribe speech to text with six engines (OpenAI-compatible Whisper, Deepgram, Google Gemini, Mistral Voxtral, AssemblyAI, or a fully offline local whisper.cpp) - with optional LLM post-processing to clean up or summarize the transcript. It runs on **desktop and mobile** (iOS and Android) and requires Obsidian **1.14.4 or newer**, and a few features are desktop-only (see [Mobile support](mobile-support.md)).

![The enhanced audio player embedded in a note, showing the waveform seek bar, transport controls, and a marker list](images/player-overview.png)

- [What is Advanced Audio Recorder?](#what-is-advanced-audio-recorder)
- [Documentation map](#documentation-map)
- [First steps](#first-steps)
- [Support](#support)

---

## What is Advanced Audio Recorder?

Advanced Audio Recorder records audio without leaving Obsidian and drops a playable embed link into your note. It is built for note-takers who want a fast voice recorder for dictation, a reliable meeting recorder for interviews and lectures, and a speech-to-text pipeline that keeps the audio and the transcript together in the vault.

What it does:

- **Records audio** from your microphone with live status-bar feedback, a ribbon microphone icon, and pause/resume.
- **Captures multiple tracks** from up to 8 input devices at once, mixed into one file or saved per device.
- **Saves in 8 formats** - WebM, OGG, WAV, MP3, FLAC, MP4, M4A, and AAC - with configurable bitrate.
- **Converts and splits** existing audio files from the right-click context menu.
- **Plays recordings back** in an enhanced waveform player with playback-speed control, skip buttons, volume, loop, timecode links, and per-file markers and chapters.
- **Cleans up audio on demand** - high-pass filter, noise gate, and loudness leveling - writing a processed copy and never touching the original.
- **Transcribes speech to text** with six engines: a Whisper API (OpenAI-compatible, e.g. Groq), Deepgram, Google Gemini, Mistral Voxtral, AssemblyAI, or a local whisper.cpp binary that runs fully offline.
- **Post-processes transcripts with an LLM** to clean up, summarize, translate or apply a custom instruction, and shapes them into structured notes with templates.
- **Records the computer's own output** beside the microphone, so a call arrives with its remote participants (Windows, macOS 14.2+), and is **driven from a terminal** for scripts.
- **Ships diagnostics** - a test recording, a system-info report, and a debug mode - for troubleshooting devices, codecs, and the runtime environment.

It runs on **desktop and mobile** (iOS and Android) and requires Obsidian **1.14.4+**, with a few features desktop-only (multi-track recording, input device selection, the command line, and local whisper.cpp transcription) - see [Mobile support](mobile-support.md). Search terms people use for this plugin include: voice recorder, dictation, meeting recorder, audio notes, speech-to-text, transcription, Whisper, Deepgram, and Gemini.

---

## Documentation map

Everything in this documentation set, grouped by topic. Each page is self-contained but links to its siblings for depth.

### Get started

| Page                                  | What it covers                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| [Getting started](getting-started.md) | Install the plugin, make your first recording, and find your way around the UI. |
| [Features](features.md)               | A tour of every feature with pointers to the detailed page for each one.        |
| [Mobile support](mobile-support.md)   | What works on iOS and Android, the platform limits, formats, and setup.         |

### Recording

| Page                                              | What it covers                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Recording](recording.md)                         | The recording workflow: start, pause/resume, stop, save progress, crash recovery, and live feedback. |
| [Multi-track recording](multi-track-recording.md) | Capture up to 8 input devices at once, mixed into one file or saved per track.                       |
| [Formats](formats.md)                             | The 8 output formats, their codecs, online vs. offline encoding, and how to choose.                  |
| [Splitting](splitting.md)                         | Automatic split into fixed-duration parts while recording, and manual split of existing files.       |
| [File operations](file-operations.md)             | Context-menu actions: audio file info, format conversion, delete, and link updates.                  |
| [Recording panel](recording-panel.md)             | The sidebar tab showing a recording's details, participants, and actions.                            |
| [Recordings base](recordings-base.md)             | Every recording of the vault as a table in Obsidian Bases, with filters, sorting and grouping.       |
| [Command line](command-line.md)                   | Every action as a terminal command: parameters, targets, answers, and a meeting scripted end to end. |

### Playback

| Page                            | What it covers                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| [Audio player](audio-player.md) | The enhanced waveform player: seek bar, transport controls, timecode links, markers, and chapters. |

### Cleanup

| Page                              | What it covers                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| [Audio cleanup](audio-cleanup.md) | On-demand DSP: high-pass filter, noise gate, and loudness leveling, with recommended settings. |

### Transcription

| Page                                          | What it covers                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [Transcription](transcription.md)             | Speech-to-text with six engines, the Transcribe dialog, output destinations and formats, the queue, and auto chapters. |
| [Speakers](transcription-speakers.md)         | Diarization, naming speakers, recognizing voices, participant profiles, and fixing lines given to the wrong speaker.   |
| [Dictionary](transcription-dictionary.md)     | Names and terms that bias recognition, per engine, and the two-pass mode.                                              |
| [Presets](transcription-presets.md)           | Every run setting kept for a kind of recording, as a profile or a template file.                                       |
| [LLM post-processing](llm-post-processing.md) | Clean up, summarize, translate, or run a custom instruction with OpenAI, Anthropic, Gemini, Mistral, or DeepSeek.      |
| [Note templates](note-templates.md)           | Shape a transcript into a structured note: parts, formats, properties, and the shipped templates.                      |
| [Quick notes](quick-notes.md)                 | Dictate into the note at the cursor, with the audio never saved and an optional LLM rewrite from a profile.            |
| [Use cases](use-cases/index.md)               | Step-by-step guides for API keys and end-to-end workflows (see Use cases below).                                       |

### Reference

| Page                                          | What it covers                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Settings reference](settings-reference.md)   | Every setting in the Settings tab - order, controls, defaults, and ranges.                    |
| [Architecture](architecture.md)               | How the plugin is structured internally, split into one page per subsystem, for contributors. |
| [Troubleshooting](troubleshooting.md)         | Fixes for common problems: no sound, missing formats, slow saves, and conversion failures.    |
| [Bug reporting guide](BUG_REPORTING_GUIDE.md) | How to collect diagnostics and file a useful bug report.                                      |

### Use cases

| Page                                                                            | What it covers                                                                |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Use cases index](use-cases/index.md)                                           | The full list of step-by-step guides.                                         |
| [OpenAI Whisper API key](use-cases/openai-whisper-api-key.md)                   | Create an OpenAI API key and configure the Whisper API engine.                |
| [Groq Whisper setup](use-cases/groq-whisper-setup.md)                           | Use Groq's fast, OpenAI-compatible Whisper endpoint.                          |
| [Deepgram API key](use-cases/deepgram-api-key.md)                               | Sign up for Deepgram and enable diarization.                                  |
| [Gemini API key](use-cases/gemini-api-key.md)                                   | Get a Google AI Studio key for the Gemini engine.                             |
| [Mistral API key](use-cases/mistral-api-key.md)                                 | Get a Mistral key for the Voxtral engine and Mistral post-processing.         |
| [AssemblyAI API key](use-cases/assemblyai-api-key.md)                           | Get an AssemblyAI key for the AssemblyAI engine.                              |
| [Anthropic API key](use-cases/anthropic-api-key.md)                             | Get a Claude key for LLM post-processing.                                     |
| [Local whisper.cpp](use-cases/local-whisper-cpp.md)                             | Run transcription fully offline with a local whisper.cpp binary and model.    |
| [Transcribe after recording](use-cases/transcribe-after-recording.md)           | Transcribe every recording automatically as soon as it stops.                 |
| [Script recordings from the terminal](use-cases/scripting-from-the-terminal.md) | Timed recordings, overnight queues, marker search and exports from a shell.   |
| [Meeting notes workflow](use-cases/meeting-notes-workflow.md)                   | Record a meeting, diarize speakers, and summarize into action items.          |
| [Recognize speakers by voice](use-cases/recognize-speakers-by-voice.md)         | Name people once and have their names filled in at the next meeting.          |
| [Language lesson](use-cases/language-lesson.md)                                 | Transcribe a lesson that moves between two languages, keeping each as spoken. |
| [Record on mobile](use-cases/record-on-mobile.md)                               | Record a memo or lecture on the phone and transcribe it with a cloud engine.  |

---

## First steps

A 30-second quick start. For the full walkthrough, see [Getting started](getting-started.md).

1. Install **Advanced Audio Recorder** from **Settings > Community plugins > Browse**, then enable it. Turn Obsidian's own **Audio recorder** core plugin off while you are there, so only one recording button is left in the ribbon. See [Getting started](getting-started.md).
2. Click the **microphone icon** in the left ribbon, or run **Start/stop recording** from the command palette (`Ctrl/Cmd + P`).
3. Speak or play audio. The status bar shows `Recording...` with **Pause** and **Stop** buttons.
4. Click the ribbon icon (or run the command) again to stop and save.
5. An audio embed link - `![[recording-….webm]]` - is inserted into your active note. Click it to play it back in the [enhanced player](audio-player.md).

The plugin assigns **no default hotkeys** to avoid conflicts - assign your own under **Settings > Hotkeys**. For a complete map of every setting, see the [Settings reference](settings-reference.md).

---

## Support

This plugin is free and open source under the [MIT License](https://github.com/akhmialeuski/advanced-audio-recorder/blob/master/LICENSE).

- **Found a bug or have a feature request?** Open an issue on [GitHub Issues](https://github.com/akhmialeuski/advanced-audio-recorder/issues). The [Bug reporting guide](BUG_REPORTING_GUIDE.md) explains how to collect the diagnostics that make a report actionable.
- **Want to support development?** [Buy Me A Coffee](https://coff.ee/akhmelevskiy) - every coffee helps keep the plugin maintained.

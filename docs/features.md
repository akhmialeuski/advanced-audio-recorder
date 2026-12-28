# Features overview

Advanced Audio Recorder is a recording plugin for [Obsidian](https://obsidian.md) on desktop and mobile. It captures audio from one or many input devices, saves it in the format you choose, and adds an enhanced player, transcription, LLM post-processing, cleanup and diagnostics. This page is a map: one or two lines per feature and a link to the guide that covers it. A few features are desktop-only. See [Mobile support](mobile-support.md).

- [Recording](#recording)
- [Working with audio files](#working-with-audio-files)
- [Playback](#playback)
- [Transcription and LLM](#transcription-and-llm)
- [Panel, recordings base, command line and diagnostics](#panel-recordings-base-command-line-and-diagnostics)

![The plugin settings tab with the documentation callout, the release notes switch under it, the audio input, output format and file storage rows, and one entry per section below them starting with Quick notes, with the output format section showing recording format, bit depth, audio bitrate and the read-only output summary](images/features-settings-overview.png)

## Recording

- **Record and save.** Start and stop from the ribbon microphone or **Start/stop recording**. The status bar shows the state with **Pause** and **Stop**. The file is saved in the background, so the next recording can start at once, and an embed is inserted in your vault's link format. **Select audio input device** switches the microphone. [Recording](recording.md)
- **Pause and resume** with **Pause/resume recording** or the status bar. Paused time is not counted. [Recording](recording.md#pausing-and-resuming)
- **Markers while recording.** Drop a bookmark or chapter at the live position from the status bar or a command. The time is frozen when you press it. [Recording](recording.md#marking-moments-while-recording)
- **Crash recovery.** Recordings are journaled to disk. After a crash, power loss or the phone closing the app, the next launch offers **Recover audio**, **Discard** or **Decide later**. [Recording](recording.md#crash-recovery)
- **Automatic splitting** saves a long recording as fixed-length parts while it runs, on desktop and mobile. [Splitting](splitting.md#automatic-splitting-during-recording)
- **System audio beside the microphone.** **Include system audio** records the computer's own output (the remote side of a call) mixed with the microphone, on Windows and macOS 14.2+. [Recording](recording.md#recording-this-computers-own-output)
- **Multi-track recording** from up to 8 devices at once, mixed into one file or saved one file per track. [Multi-track recording](multi-track-recording.md)
- **Formats.** WebM (default), OGG, WAV, MP3, FLAC, MP4, M4A and AAC. Offline formats are re-encoded after you stop and marked `(offline)`. [Formats](formats.md)
- **Input processing and live feedback.** Noise suppression, echo cancellation and gain control, a level meter, live stats, and a draggable recording banner on mobile. [Recording](recording.md#live-feedback)

## Working with audio files

Every action below is in the context menu of an audio file, its embed and its player, and in the command palette.

- **Convert audio format** to another format and bitrate, optionally deleting the source and updating links. [File operations](file-operations.md#convert-audio-format)
- **Split audio into parts** of a fixed length, or **Cut at chapters**, with WAV split losslessly. [Splitting](splitting.md#manual-splitting-existing-file)
- **Audio file info** shows duration, codec, bitrate, sample rate and channels, with **Copy as Markdown**. [File operations](file-operations.md#audio-file-info)
- **Delete recording & link to file** also removes the embed. In the File Explorer, Obsidian's own **Delete** takes the markers and transcript data along. [File operations](file-operations.md#delete-recording)
- **Clean up audio** writes a `...-processed.wav` copy with a high-pass filter, noise gate and loudness leveling. [Audio cleanup](audio-cleanup.md)

![The plugin's ten entries in the context menu of an audio file, from Audio file info through Structure transcript with a template to Export chapters and markers, with transcription, rename speakers and auto chapters all enabled](images/context-menu-file-explorer.png)

## Playback

- **Enhanced audio player** replaces the built-in embed with a waveform seek bar, speed presets, skip, volume, loop, chapter repeat and a copy-timestamp-link button. It resumes where you stopped, answers the lock screen and media keys, and shows a control strip in the status bar while playing. Every action is a hotkey-bindable command. [Audio player](audio-player.md)
- **Live voice boost** applies the cleanup chain to a recording while it plays, without writing a copy. [Audio player](audio-player.md#voice-boost)
- **Markers and chapters** per recording, shown on the seek bar and in a list where you jump, rename, move, note, colour or delete them. They live in a sidecar that follows the recording. [Audio player](audio-player.md#markers-and-chapters)
- **Search markers and chapters** across the whole vault, and **export** them as a timecoded list, a cue sheet or a clickable Markdown outline. [Audio player](audio-player.md#exporting-chapters-and-markers)
- **Timecode links** (`#t=1:30`) seek the player, so a click on a transcript line plays it. [Audio player](audio-player.md#timecode-links)

![Enhanced audio player with waveform seek bar, speed, skip, volume, loop, and time display](images/player-overview.png)

![The waveform seek bar with marker ticks above a marker list whose rows carry a time, a title, a note, a length, a colour and a delete button](images/player-marker-list.png)

## Transcription and LLM

- **Transcription** with six engines: Whisper API (OpenAI-compatible), Deepgram, Google Gemini, Mistral Voxtral, AssemblyAI and local whisper.cpp. Output goes into the note, a JSON/SRT/VTT/TXT file, or both, and can start by itself after recording. [Transcription](transcription.md)
- **Speakers.** Diarization on four engines, **Rename speakers** with a sample of each voice, people recognized by voice on your device, participant profiles, and fixing a line given to the wrong speaker or cut into several. [Speakers](transcription-speakers.md), [step-by-step guide to recognizing voices](use-cases/recognize-speakers-by-voice.md)
- **Dictionary** of names and terms that biases recognition. [Dictionary](transcription-dictionary.md)
- **Presets** keep every run setting for a kind of recording, as a profile or a template file. [Presets](transcription-presets.md)
- **Transcription queue** for a whole folder, with a cost preview. It survives a restart. **Transcribe the parts that failed** re-sends only the missing parts. [Transcription](transcription.md)
- **LLM post-processing** cleans up, summarizes, translates or applies your own instruction, with OpenAI, Anthropic, Gemini, Mistral or DeepSeek and named prompt profiles per task. [LLM post-processing](llm-post-processing.md)
- **Note templates** shape a transcript into a structured note with properties, sections and the transcript itself. [Note templates](note-templates.md)
- **Auto chapters** has an LLM divide a transcribed recording into titled chapters, after each transcription or on demand. [Transcription](transcription.md#auto-chapters)
- **Quick notes** dictate text at the cursor, optionally rewritten by an LLM profile, without saving audio. [Quick notes](quick-notes.md)

![The Transcribe audio dialog with the preset, language, participant profile and destination rows up front and every other per-run option in a collapsed More options block above the Transcribe button](images/transcription-dialog.png)

## Panel, recordings base, command line and diagnostics

- **Recording panel**, a sidebar tab with the open recording's details, transcription, participants, save progress and file actions. [Recording panel](recording-panel.md)
- **Recordings base**: every recording of the vault in a table of Obsidian Bases, with its length, transcript, speakers, markers and linked note. [Recordings base](recordings-base.md)
- **Command line** (desktop): every action of the plugin from a terminal, for scripts. [Command line](command-line.md)
- **Diagnostics**: **Test recording** (a 5-second clip, nothing saved), **System info** (a JSON snapshot without API keys), and **Debug mode** logging. [Troubleshooting](troubleshooting.md)

![The System diagnostics modal with the Copy to clipboard button above the JSON snapshot of plugin settings and environment](images/modal-system-info.png)

See the [documentation home](index.md) for every guide, [Getting started](getting-started.md) for a first run, and the [Settings reference](settings-reference.md) for every control.

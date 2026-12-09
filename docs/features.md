# Features overview

Advanced Audio Recorder is a recording plugin for [Obsidian](https://obsidian.md) that runs on desktop and mobile, captures audio from one or many input devices, saves it in the format you choose, and layers on an enhanced player, transcription, on-demand cleanup, and diagnostics. This page is a complete catalog of every feature in the plugin: each one gets a short summary and a **Learn more** link to its deep-dive doc. Use it as a map - start anywhere, then follow the links for full procedures, settings, and limitations. A few features are desktop-only; see [Mobile support](mobile-support.md).

- [Recording](#recording)
- [Command line (desktop)](#command-line-desktop)
- [Pause and resume](#pause-and-resume)
- [Markers while recording](#markers-while-recording)
- [Crash recovery](#crash-recovery)
- [Automatic splitting](#automatic-splitting)
- [System audio beside the microphone](#system-audio-beside-the-microphone)
- [Multi-track recording](#multi-track-recording)
- [Output formats and encoding](#output-formats-and-encoding)
- [Format conversion](#format-conversion)
- [Manual splitting](#manual-splitting)
- [Audio file info](#audio-file-info)
- [Delete and delete-and-link](#delete-and-delete-and-link)
- [Enhanced audio player](#enhanced-audio-player)
- [Markers and chapters](#markers-and-chapters)
- [On-demand audio cleanup](#on-demand-audio-cleanup)
- [Live voice boost](#live-voice-boost)
- [Input processing and live feedback](#input-processing-and-live-feedback)
- [Transcription](#transcription)
- [Exporting chapters and markers](#exporting-chapters-and-markers)
- [Transcription queue](#transcription-queue)
- [Transcribing the parts that failed](#transcribing-the-parts-that-failed)
- [LLM post-processing](#llm-post-processing)
- [Auto chapters](#auto-chapters)
- [Quick notes](#quick-notes)
- [Recording panel](#recording-panel)
- [Diagnostics](#diagnostics)
- [Feature matrix](#feature-matrix)

![The plugin settings tab with the documentation callout, the release notes switch under it, the audio input, output format and file storage rows, and one entry per section below them starting with Quick notes, with the output format section showing recording format, bit depth, audio bitrate and the read-only output summary](images/features-settings-overview.png)

---

## Recording

Start and stop a recording from the **microphone icon** in the left ribbon or with the `Start/stop recording` command. While recording, the ribbon icon turns red and pulses, and the **status bar** shows `Recording...` with **Pause** and **Stop** buttons. When you stop, the plugin flushes its buffers, assembles the file, writes it to your save location, and inserts an embed link into the active note, written in your vault's link format (`![[filename.ext]]` with the default wikilinks). The save runs in the background: the recorder is free as soon as the capture ends, so the next recording can start while the last one is still being written, and saves run one at a time in the order the recordings stopped. For longer recordings a save-progress bar walks through stages (`Saving...` > `Flushing buffers...` > `Assembling audio...` > `Writing file...` > `Cleaning up...` > `Saved`) whenever nothing is being recorded.

To choose which microphone is used, run the `Select audio input device` command. It opens a quick-pick list of the detected input devices with the one in use marked, and choosing one saves it to settings immediately and shows a confirmation notice.

Learn more: [Recording](recording.md)

## Command line (desktop)

The desktop app takes commands from a terminal, and the plugin answers one for every action it has: recording, the actions on a recording, transcribing into a note, naming speakers, chapters, transcript edits, playback, markers, the queue and the marker search. Every action is defined once and offered in three places at the same time - the command palette (and so a hotkey), its context menu, and the command line - so none of them is missing from any. A command names its recording the way Obsidian's own commands name a file, or a note and the recordings it embeds, and answers with what it did or why it did nothing. Nothing here exists on mobile, or on an older desktop build.

Learn more: [Command line](command-line.md)

## Pause and resume

Pause an active recording and pick it up again without losing what you have captured. Run `Pause/resume recording` or click **Pause** in the status bar; the bar then reads `Recording paused` with **Resume** and **Stop**. Paused time is excluded from the elapsed counter, so the timer reflects actual recorded audio. The command is available only while a recording is active, so the key bound to it stays free the rest of the time.

Learn more: [Recording](recording.md#pausing-and-resuming)

## Markers while recording

When **Markers and chapters** is enabled, you can drop a bookmark or chapter at the live position without waiting for playback. Click **Add marker** in the status bar or run `Add marker/chapter at current position` (available while recording or paused). Two more commands - `Add bookmark at current recording position` and `Add chapter at current recording position` - drop a marker of that kind directly, skipping the kind selector, so each can be bound to its own hotkey. A small dialog lets you name the marker and choose its kind, and the timestamp is **frozen at the moment you triggered it** so naming never shifts the position. The marker is attached to the recording's sidecar at save and appears in the enhanced player once the recording stops.

Learn more: [Recording](recording.md#marking-moments-while-recording)

## Crash recovery

Recordings journal what they have already put on disk (`recording-journal.json` in the plugin folder) while a session is active, on desktop and on mobile alike. If Obsidian crashes, loses power, the plugin is disabled mid-recording, or a phone's operating system closes the app in the background, the next launch detects the interrupted session and offers a modal with three choices: **Recover audio** (reassembles surviving segments with no re-encode, mixes a multi-track session into the single file a normal stop would have written, and keeps mobile part files where they already are), **Discard** (deletes the temporary files, and on mobile the parts of that session with them), or **Decide later** (prompt returns next launch). Audio still buffered in memory at the moment of the crash cannot be recovered; everything already written to disk can, which on mobile is every part the recording finished.

Learn more: [Recording](recording.md#crash-recovery)

## Automatic splitting

Enable **Split recordings automatically** to save a recording as separate part files of a fixed duration (`...-part1.webm`, `...-part2.webm`, ...) instead of one long file. Each finished part is written to disk while recording continues, and links to all parts are inserted into the note when you stop. WAV is split sample-exactly; compressed formats restart the recorder at each boundary, so parts are approximately the configured length. It works on mobile as well, where it also bounds how much an interrupted session can lose. Auto-split is not applied to a session that mixes several tracks into one file.

Learn more: [Splitting](splitting.md#automatic-splitting-during-recording)

## System audio beside the microphone

Turn on **Include system audio** under **Audio input** and a recording captures two tracks - the microphone as the rows beside that switch describe it, and this computer's own output - mixed into one file. It is how the remote participants of a Zoom, Teams or Meet call reach a recording with nothing installed and nothing else configured. Electron grants the machine's output on Windows, and on macOS 14.2 or later once **Obsidian** is allowed under **Screen & System Audio Recording** in System Settings, and the row names the reason where the build cannot; the switch is off on mobile, which cannot open two captures at once, and it stands down while multi-track recording is on, where a track's own source row says the same thing with every answer left open.

Learn more: [Recording this computer's own output](recording.md#recording-this-computers-own-output)

## Multi-track recording

Record from up to 8 input devices at the same time. Enable **Multi-track recording**, set the **Maximum tracks** count, assign an **Audio source** to each track, and pick the **Output mode**: **Single file** mixes all tracks into one file, **Multiple files** saves one file per track. Each track runs its own recorder; all tracks start and stop together. In **Multiple files** mode, file names use the source/device name (with the track number appended so files sharing a device never collide).

Learn more: [Multi-track recording](multi-track-recording.md)

## Output formats and encoding

The plugin supports 8 output formats - **WebM** (default), **OGG**, **WAV**, **MP3**, **FLAC**, **MP4**, **M4A**, and **AAC** - with availability detected at runtime from your platform's MediaRecorder support. **Online** formats are written in real time by the browser's MediaRecorder; **offline** formats (MP3, FLAC, AAC, and sometimes MP4/M4A) are captured in an intermediate container and re-encoded after you stop, with packets copied without re-encoding when the codec already matches. The settings tab marks offline formats with an `(offline)` label.

Learn more: [Formats](formats.md)

## Format conversion

Right-click any audio file (in the File Explorer, on an embed link, or on an embedded player) and choose **Convert audio format** to transcode it to a different format. The dialog offers a **Target format** (with encoder description), a **Bitrate** selection (24-320 kbps, cut to what the target format can write), a **Delete source file** toggle, and an **Update links in notes** choice (`Do nothing`, `Replace source link`, `Insert after source link`). Conversion runs through the streaming Mediabunny pipeline in chunks and re-encodes at the chosen bitrate, WAV targets included; a full decode is only the fallback for a source the pipeline cannot read.

Learn more: [File operations](file-operations.md#convert-audio-format)

## Manual splitting

Right-click an audio file and choose **Split audio into parts** to break an existing recording into fixed-duration parts. The dialog offers a **Part duration** (1-180 minutes), a **Part name suffix**, a re-encode **Bitrate** (24-320 kbps, hidden for WAV and FLAC sources), a **Delete source file** toggle, and **Update links in notes**. WAV files are split losslessly at the byte level (so even multi-gigabyte files are handled); compressed formats are decoded in one pass and each part is re-encoded as it is cut, without holding the decoded recording in memory. Link updates apply across the whole vault and cover both wikilinks and Markdown links.

Learn more: [Splitting](splitting.md#manual-splitting-existing-file)

## Audio file info

Right-click an audio file and choose **Audio file info** to open a modal with its metadata: file name and size, duration (HH:MM:SS), container format (MIME type), audio codec, bitrate, sample rate, and channels (Mono/Stereo). A **Copy as Markdown** button copies all of it as a formatted Markdown list - handy when filing bug reports.

Learn more: [File operations](file-operations.md#audio-file-info)

## Delete and delete-and-link

Two context-menu actions remove recordings safely. **Delete recording** moves the audio file to the system trash. **Delete recording & link to file** moves the file to the trash **and** removes its embed link from the editor; it is available when you right-click a link in the editor or an embedded player.

Learn more: [File operations](file-operations.md#delete-recording)

## Enhanced audio player

When **Enhanced audio player** is enabled, the plugin replaces Obsidian's built-in audio embed with a richer player anywhere an audio file is embedded. It adds a **waveform seek bar** (click, drag, or use the keyboard to seek; the played portion uses the theme accent), **playback speed** presets (0.5x-3x), **skip** buttons whose step is a setting, **volume** and **mute**, a **loop** toggle, a **repeat chapter** toggle, a **time display** (elapsed/total), and a **copy timestamp link** button. A recording you leave part-heard **resumes where you stopped** the next time you open it, unless the embed names a position of its own. Playback is also announced to the **operating system**, so the lock screen, the media keys, and a headset button drive the same recording, with chapter jumps mapped to previous and next track. The command **Search markers and chapters** finds any marker in the **whole vault** by its name, its recording, or its note, and plays the recording from it. While a recording plays, the same transport, volume, marker, chapter, and time controls also appear in the **status bar**, and they dismiss when playback stops. Each of those actions, plus the speed steps and the chapter jumps, is also a **command**, so any of them can carry a hotkey; the commands are offered only while a recording is playing. Timecode links (`#t=90`, `#t=1:30`, `#t=1:02:03`) jump a visible player to that position, so clicking a transcript timestamp moves playback straight to that line. The enhanced player takes over audio-only files; files with a video track and undecodable files keep Obsidian's built-in player.

![Enhanced audio player with waveform seek bar, speed, skip, volume, loop, and time display](images/player-overview.png)

Learn more: [Audio player](audio-player.md)

## Markers and chapters

With **Markers and chapters** enabled, each recording carries per-file **bookmarks** (jump points) and **chapters** (named segments). Add a bookmark with the bookmark button or by double-clicking the waveform; add a chapter with the chapter button. Markers and chapters render on the seek bar (ticks and labelled boundaries), an optional **marker list** below the player lets you jump to, rename, move, note, colour, or delete each entry, and prev/next chapter buttons navigate between boundaries. A marker is moved by typing a new time or by taking the current playback position, which is the usual correction for one pressed a beat late; its note holds the reason a short label cannot, and its colour tells apart what different markers are for, on the row and on the seek bar alike. Markers are stored in a sidecar file next to the recording (e.g. `recording.webm.markers.json`), so they travel with the vault and follow rename, move, and delete. Editing is allowed in Live Preview; markers are read-only (still clickable) in Reading view.

![The waveform seek bar with marker ticks above a marker list whose rows carry a time, a title, a note, a length, a colour and a delete button](images/player-marker-list.png)

Learn more: [Audio player](audio-player.md#markers-and-chapters)

## On-demand audio cleanup

Right-click an audio file (or its embed) and choose **Clean up audio** to run offline DSP that removes noise (high-pass filter + noise gate) and evens out loudness (loudness leveling), writing a `...-processed.wav` copy and leaving the original untouched. It runs only when you ask and never alters live recording. The dialog starts from your **Audio cleanup defaults** but each stage and value can be overridden per run.

Learn more: [Audio cleanup](audio-cleanup.md)

## Live voice boost

The **voice boost** button in the enhanced player applies the cleanup chain to a recording **while it plays**, so a quiet passage becomes intelligible without writing a processed copy first. It renders the same **Audio cleanup defaults** the dialog starts from, it decodes nothing, and it has no size or length limit. The recording on disk is never touched, and switching the button off returns the audio to how it sounded. The switch is remembered for the session and applies to every player on screen, so it is not a per-recording setting. Like the offline cleanup, only the stages enabled in the defaults are rendered, and on a runtime without the required Web Audio nodes the button is not offered.

Learn more: [Audio player](audio-player.md#voice-boost)

## Input processing and live feedback

Control the browser's microphone processing and watch live feedback while recording, all under **Audio processing & feedback**. Toggles for **Noise suppression**, **Echo cancellation**, and **Automatic gain control** (all default On) are applied to the input stream and the diagnostics test recording. The **Input level meter** shows a live VU meter in the status bar, **Recording stats** show live elapsed time and growing total size. The mobile app has a settings page of its own, **Mobile**, where **Show recording banner** marks an in-progress recording where there is no ribbon icon. The banner can be dragged to one of six places along the top and bottom edges of the screen, and **Banner position** on the same page sets or resets that place.

Learn more: [Recording](recording.md#live-feedback)

## Transcription

When **Enable transcription** is on, recordings and existing audio files can be converted to text. Run it from the **Transcribe audio** context-menu action, the identically named palette command, or automatically with **Transcribe after recording**. Six engines are available: **Whisper API (OpenAI-compatible)**, **Deepgram**, **Google Gemini**, **Mistral Voxtral**, **AssemblyAI**, and **Local whisper.cpp (desktop)**. **Speaker diarization** is supported on Deepgram, Gemini, Voxtral, and AssemblyAI, and the **Rename speakers** action turns `Speaker 1` into real names - playing a sample of each speaker so you can tell who is who, and keeping the participant roster with the recording. When diarization puts two people's words on one line, **Split selection into another speaker** gives the selected words to the right speaker and fixes their times in the note and the transcript files. When it cuts one turn into several lines, **Merge selected lines into one** joins them back into one line of one speaker. Output can be inserted into the note, saved to a sidecar file (JSON / SRT / WebVTT / TXT), or both, with fully configurable in-note formatting. While a job runs, a progress dialog shows a progress bar, elapsed timer, **Cancel**, and **Minimize** (sends the job to the status bar so you can keep working).

![The Transcribe audio dialog with the preset, language, participant profile and destination rows up front and every other per-run option in a collapsed More options block above the Transcribe button](images/transcription-dialog.png)

Learn more: [Transcription](transcription.md)

## Exporting chapters and markers

Write a recording's markup out where the rest of the world can read it: a **timecoded list** for a video description, a **cue sheet** for players and audio editors, or a **Markdown outline** whose timecodes are clickable links into the recording. The two file forms are written beside the audio; the outline goes into the open note or onto the clipboard.

Learn more: [Audio player](audio-player.md)

Chapters also divide the audio itself: the split dialog offers **Cut at chapters** for a recording that has them, naming each part after the chapter it holds.

## Transcription queue

Right-click a folder and choose **Transcribe every recording in this folder** to queue all of them at once, with a preview of what will run and roughly what it will cost. The queue runs one recording at a time, shows what each is doing, and can be paused, resumed, or trimmed an entry at a time. It is kept on disk, so closing Obsidian does not lose it: a queue with work left is offered back on the next start rather than resumed without asking, since carrying on spends money.

Learn more: [Transcription](transcription.md)

## Transcribing the parts that failed

A long recording is transcribed in parts, and a part can fail on its own. The run keeps what came back and records what it lost, with the time bounds of each missing part. **Transcribe the parts that failed** sends exactly those again and splices the result into the transcript already written, rewriting the files it finds rather than adding a second set beside them and filling in the note the transcript was inserted into by the timecodes of its lines, so your edits around the gap stay, and you are billed for the missing minutes instead of the whole recording.

Learn more: [Transcription](transcription.md)

## LLM post-processing

Optionally pass a finished transcript through an LLM to **clean up** punctuation and formatting (preserving wording, timestamps, and speakers), **summarize** it into key points and action items, **translate** it into another language, or apply a **custom instruction**. A translation is written beside the original rather than over it, one line per spoken segment, so it carries the recording's own timings and the SubRip and WebVTT outputs come out translated with matching timecodes. The Whisper API additionally offers its own operation for translating the speech into English during recognition. Each task keeps a catalogue of named prompt profiles, so a standup and a client call can be summarized on their own terms. Five engines are offered, each configured once on its own page and each with its own default model:

- **OpenAI** runs `gpt-6.1-terra` by default.
- **Anthropic (Claude)** runs `claude-opus-5-5` by default.
- **Google Gemini** runs `gemini-4-hydrogen` by default.
- **Mistral** runs `mistral-medium-latest` by default.
- **DeepSeek** runs `deepseek-flash` by default.

The OpenAI, Gemini and Mistral pages are shared with the matching transcription engines, while Anthropic and DeepSeek keep their own. Auto chapters, the advanced two-pass agents and quick notes each pick an engine of their own, so a run can summarize with one service and title its chapters with another.

Learn more: [LLM post-processing](llm-post-processing.md)

## Auto chapters

With **Auto chapters** enabled, the **Generate chapters from transcript** action (context menu, editor menu, command palette) asks the configured LLM to divide a transcribed recording into titled chapters, written to the recording's marker sidecar and shown in the enhanced player. It requires an existing transcript (sidecar file or in-note transcript with timecode links) and asks you to transcribe first when none is found. How the recording is split follows a selectable **chapter guidance profile**: a built-in **Default** is seeded and editable, and you can add profiles for specific cases and pick the right one per recording. An optional **Generate chapters after transcription** toggle runs it automatically after each transcription. Re-running replaces only previously generated chapters - bookmarks and manual chapters are kept.

Learn more: [Transcription](transcription.md#auto-chapters)

## Quick notes

With **Enable quick notes** on its own settings entry, a waveform button joins the recorder's microphone in the ribbon, together with the **Start/stop quick note** command. Press it, dictate, press it again, and the recognized text is inserted in the note you started in, where the cursor stood when you started. The audio is held in memory only and dropped once the text is ready, so nothing is saved to the vault. While it records and while it is processed, the status bar shows it the way it shows a recording, stage by stage. A selectable **quick note profile** can rewrite the dictation with an LLM before it is inserted, turning it into a tidy paragraph, a bulleted list or a task; with the default **None**, the text goes in as it was recognized. The engine that hears the dictation and the engine that rewrites it are picked on their own rows, independently of the engines recordings use. With Google Gemini on both rows, one request hears the dictation and rewrites it.

Learn more: [Quick notes](quick-notes.md)

## Recording panel

A sidebar tab under the plugin's microphone icon, placed in the right sidebar the first time the plugin runs with it on a device, shows what the plugin knows about the recording in front of you: the recording opened on its own, or the one a meeting note embeds or links to. Laid out like Obsidian's Properties block, in sections you can fold, it lists the file's duration, size and format, the engine, language and time it was transcribed, and the participants of the recording, each with the speaker label given to their name. While stopped recordings are saved in the background, it lists them above the recording, the one being saved with its progress and the others in the order they wait. One row of icons at its top runs the recording's file actions, the same ones the file menu offers, and ends with buttons that start and stop a recording, show the transcription queue and open the settings. **Open the recording panel** brings a closed panel back.

Learn more: [Recording panel](recording-panel.md)

## Diagnostics

Three tools under **Diagnostics** help you verify your setup and report problems. **Test recording** captures a 5-second clip with your current settings and plays it back; nothing is saved. **System info** opens a modal with full diagnostics (Obsidian, Electron and Chromium versions, platform and operating system version, devices, whether this computer's own output can be captured, supported formats and codecs, active configuration, and the recording-related settings) plus a **Copy to clipboard** button. API keys and the transcription, player and cleanup settings are left out of it. **Debug mode** enables verbose console logs prefixed with `[AudioRecorder]`.

![The System diagnostics modal with the Copy to clipboard button above the JSON snapshot of plugin settings and environment](images/modal-system-info.png)

Learn more: [Troubleshooting](troubleshooting.md) and [Bug reporting guide](BUG_REPORTING_GUIDE.md)

![The plugin's eleven entries in the context menu of an audio file, from Audio file info through Structure transcript with a template to Delete recording, with transcription, rename speakers and auto chapters all enabled](images/context-menu-file-explorer.png)

---

## Feature matrix

| Feature                       | What it does                                                               | Where to configure                              | Deep-dive link                                                 |
| ----------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------- |
| Recording                     | Start/stop capture; ribbon, status bar, save-progress feedback             | Ribbon icon / command palette                   | [Recording](recording.md)                                      |
| Switch input device           | Dialog to change the microphone                                            | Command palette                                 | [Recording](recording.md#switching-the-input-device)           |
| Command line (desktop)        | Every action of the plugin from a terminal, for scripts                    | Obsidian CLI                                    | [Command line](command-line.md)                                |
| Pause and resume              | Pause and continue a session without losing progress                       | Command palette / status bar                    | [Recording](recording.md#pausing-and-resuming)                 |
| Markers while recording       | Drop a bookmark or chapter at the live position                            | Status bar / command palette (markers enabled)  | [Recording](recording.md#marking-moments-while-recording)      |
| Crash recovery                | Recover audio after a crash, power loss, or mid-recording disable          | Automatic modal on next launch                  | [Recording](recording.md#crash-recovery)                       |
| Automatic splitting           | Save a recording as fixed-duration part files                              | Settings > Audio splitting                      | [Splitting](splitting.md#automatic-splitting-during-recording) |
| Include system audio          | Record this computer's own output beside the microphone, as one mixed file | Settings > Audio input                          | [Recording](recording.md#recording-this-computers-own-output)  |
| Multi-track recording         | Capture up to 8 input devices at once; single or per-track files           | Settings > Multi-track recording                | [Multi-track recording](multi-track-recording.md)              |
| Output formats and encoding   | 8 formats with online/offline encoding                                     | Settings > Output format                        | [Formats](formats.md)                                          |
| Format conversion             | Transcode a file to another format and bitrate                             | Context menu / palette > Convert audio format   | [File operations](file-operations.md#convert-audio-format)     |
| Manual splitting              | Split an existing file into fixed-duration parts                           | Context menu / palette > Split audio into parts | [Splitting](splitting.md#manual-splitting-existing-file)       |
| Audio file info               | Inspect metadata; copy it as Markdown                                      | Context menu / palette > Audio file info        | [File operations](file-operations.md#audio-file-info)          |
| Delete / delete and link      | Trash a recording, optionally removing its embed link                      | Context menu / palette > Delete actions         | [File operations](file-operations.md#delete-recording)         |
| Enhanced audio player         | Waveform seek bar, speed, skip, volume, loop, timecode links               | Settings > Audio player                         | [Audio player](audio-player.md)                                |
| Playback commands             | Transport, speed, chapters, and markers as hotkey-bindable commands        | Command palette (while playing)                 | [Audio player](audio-player.md#playback-commands-and-hotkeys)  |
| Markers and chapters          | Per-file bookmarks and chapters stored in a sidecar                        | Settings > Audio player                         | [Audio player](audio-player.md#markers-and-chapters)           |
| On-demand audio cleanup       | Offline noise removal and loudness leveling to a new copy                  | Context menu / palette > Clean up audio         | [Audio cleanup](audio-cleanup.md)                              |
| Live voice boost              | Cleanup stages applied to a recording as it plays                          | Settings > Audio cleanup defaults               | [Audio player](audio-player.md#voice-boost)                    |
| Input processing and feedback | Noise/echo/AGC toggles, input meter, stats                                 | Settings > Audio processing & feedback          | [Recording](recording.md#live-feedback)                        |
| Mobile recording banner       | Floating timer and stop button, draggable to six places on screen          | Settings > Mobile                               | [Recording](recording.md#mobile-recording-banner)              |
| Transcription                 | Speech-to-text via 5 engines, diarization, output formats                  | Settings > Transcription                        | [Transcription](transcription.md)                              |
| LLM post-processing           | Clean up, summarize, or custom-process a transcript with an LLM            | Settings > Transcription > LLM post-processing  | [LLM post-processing](llm-post-processing.md)                  |
| Auto chapters                 | LLM-generated titled chapters from an existing transcript                  | Settings > Transcription > Auto chapters        | [Transcription](transcription.md#auto-chapters)                |
| Quick notes                   | Dictate text at the cursor, optionally rewritten by an LLM profile         | Settings > Quick notes                          | [Quick notes](quick-notes.md)                                  |
| Recording panel               | Sidebar tab with a recording's details, participants and actions           | Palette > Open the recording panel              | [Recording panel](recording-panel.md)                          |
| Diagnostics                   | Test recording, system info, debug mode                                    | Settings > Diagnostics                          | [Troubleshooting](troubleshooting.md)                          |

---

See the [documentation home](index.md) for the full set of guides, the [getting started](getting-started.md) walkthrough for a guided first run, and the [settings reference](settings-reference.md) for every control in one place.

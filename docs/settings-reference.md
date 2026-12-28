# Settings reference

Every setting of **Advanced Audio Recorder** (**Settings > Advanced Audio Recorder**), in the order the tab shows them, with options and defaults. Each section links to its task guide.

The main tab keeps inline what a recording needs before a session: input, output format and file storage. Everything else sits behind an entry that shows what it holds (quick notes, transcription, splitting, multi-track, player, audio processing, cleanup defaults, mobile, diagnostics). An entry shows a warning marker when something is missing: an engine in use without a key or model, multi-track on with no track input, or more than one track asking for this computer's output.

**Profiles.** Every catalogue of named profiles is two rows: a dropdown in the singular (e.g. **Dictionary profile**) picks the default and offers **None**. A page in the plural (e.g. **Dictionary profiles**) adds, renames, edits, deletes and reorders them (by dragging). Each profile has its own page with its text (typed, or read from a note per its **Source** row, a preset can also be a [template file](transcription-presets.md#presets-kept-as-template-files)), a switch that puts it in use, rename and delete. Prompt profiles and note templates also have a **Template variables** row that checks the [facts of the run](llm-post-processing.md#facts-of-the-run-in-a-prompt) they name.

- [Where settings live and how they apply](#where-settings-live-and-how-they-apply)
- [Documentation and release notes](#documentation-and-release-notes)
- [Audio input](#audio-input)
- [Output format](#output-format)
- [File storage](#file-storage)
- [Quick notes](#quick-notes)
- [Audio splitting](#audio-splitting)
- [Multi-track recording](#multi-track-recording)
- [Audio player](#audio-player)
- [Transcription](#transcription) · [Engines](#engines) · [Presets](#presets) · [Transcript output](#transcript-output) · [Auto chapters](#auto-chapters) · [LLM post-processing](#llm-post-processing) · [Advanced settings](#advanced-settings)
- [Audio processing & feedback](#audio-processing--feedback)
- [Audio cleanup defaults](#audio-cleanup-defaults)
- [Mobile](#mobile)
- [Diagnostics](#diagnostics)
- [Settings backup and recovery](#settings-backup-and-recovery)

## Where settings live and how they apply

Settings are stored in the plugin's `data.json` on this device. API keys are in Obsidian's keychain (see [Engines](#engines)). Changes save at once: toggles and dropdowns immediately, number fields when committed (Enter, leaving the field, or its arrows), minus and plus buttons on each press, text fields shortly after you stop typing. There is no Save button.

Controls that reveal others:

- **Save recordings near active file** reveals **Active file subfolder**.
- **Enable multi-track recording** disables **Include system audio** and reveals **Maximum tracks**, **Output mode** and the per-track rows. **Single file** mode also reveals **Match track levels** and per-track **level** and **position**.
- **Show recording banner** reveals **Banner position**.
- **Enhanced audio player** reveals **Show waveform**, **Markers and chapters** and **Skip step**.
- **Enable transcription** reveals the rest of Transcription, Presets, Transcript output, post-processing and Advanced. Engine fields stay on their pages under **Engines**.
- **LLM post-processing** reveals its engine, task and prompt rows.
- **Auto chapters** reveals **Chapters engine** and, while transcription is on, **Generate chapters after transcription**. With transcription off, Auto chapters and **Engines** stay visible (old transcripts can still be chaptered). Transcript output, post-processing and advanced go away.

Player settings apply live to open players. Other changes (format, save folder) apply to the next action that uses them.

## Documentation and release notes

| Control                    | What it does                                                                                                                                                                                 | Options / range | Default |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- |
| **Open the documentation** | Callout at the top of the tab. Opens the `docs/` folder on GitHub                                                                                                                            | Link            | -       |
| **Release notes**          | Shows **What's new** the first time a new version runs, listing every release since yours. **Show what's new** opens it any time. See [After an update](getting-started.md#after-an-update). | On / Off        | On      |

## Audio input

Microphone, sample rate, channel layout, and whether this computer's output is recorded too. The device list refreshes when devices change. See [Recording](recording.md).

![Audio input settings with the input device dropdown, the Include system audio switch, the sample rate dropdown and the recording channels dropdown](images/settings-audio-input.png)

| Setting                  | What it does                                                                                                                                                                                                                                                                                                          | Options / range                                                                             | Default                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------- |
| **Input device**         | Device for single-track recordings. The **Select audio input device** command picks one too and saves it here.                                                                                                                                                                                                        | Detected devices                                                                            | None until you pick one |
| **Include system audio** | Records this computer's output beside the microphone into one file, so the far side of a call is captured. The row says why a platform cannot, or which macOS permission is needed. Off on mobile and with multi-track. See [Recording this computer's own output](recording.md#recording-this-computers-own-output). | On / Off                                                                                    | Off                     |
| **Sample rate**          | Sample rate in Hz. All values are offered everywhere, since `getUserMedia` silently substitutes a rate it cannot deliver.                                                                                                                                                                                             | 8000 / 16000 / 22050 / 44100 / 48000                                                        | 44100                   |
| **Recording channels**   | Layout for single-track recordings and the test recording. Disabled (choice kept) while the device is mono-only or disconnected. See [Recording in mono](recording.md#recording-in-mono).                                                                                                                             | Same as input device / Mono (mix all channels) / Mono (left channel) / Mono (right channel) | Same as input device    |

## Output format

Final format, quality, and how conversions treat the source. Offline formats are labelled `(offline)`. See [Formats](formats.md) and [File operations](file-operations.md).

![Output format settings with the recording format, bit depth and audio bitrate dropdowns, the read-only output summary, and the two conversion rows](images/settings-output-format.png)

| Setting                            | What it does                                                                                                                                                                                                     | Options / range                                             | Default             |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------- |
| **Recording format**               | Format a recording is saved in. Formats this device cannot record are blocked                                                                                                                                    | WebM, OGG, WAV, MP3, FLAC, MP4, M4A, AAC (as detected)      | WebM                |
| **Bit depth**                      | Sample width of a WAV captured as raw PCM. Greyed out (value kept) where WAV goes through a compressed intermediate. See [Bit depth](formats.md#bit-depth).                                                      | 16-bit integer / 24-bit integer / 32-bit float              | 16-bit integer      |
| **Audio bitrate**                  | Lists only what the format, channel layout and this encoder can write. Refreshed when channels, system audio or a track row change. Hidden for raw-PCM WAV. See [Bitrate guidance](formats.md#bitrate-guidance). | 24-320 kbps                                                 | 128 kbps            |
| **Output summary**                 | Read-only: format, bitrate, compression and encoder in effect                                                                                                                                                    | -                                                           | -                   |
| **Delete source after conversion** | Delete the original after a successful conversion                                                                                                                                                                | On / Off                                                    | Off                 |
| **Update links after conversion**  | What happens to note links to the source                                                                                                                                                                         | Do nothing / Replace source link / Insert after source link | Replace source link |

## File storage

Where recordings go, their names, and where the embed link lands. See [Recording](recording.md).

![File storage settings with the save folder field, the save near active file toggle, the active file subfolder, file prefix and file name template fields, and the insert at original position toggle](images/settings-file-storage.png)

| Setting                              | What it does                                                                                                                                                                                                          | Options / range                      | Default                               |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------- |
| **Save folder**                      | Vault folder for recordings (folders are suggested as you type)                                                                                                                                                       | Any vault folder path (autocomplete) | Vault root                            |
| **Save recordings near active file** | Save beside the active note. Wins over **Save folder**                                                                                                                                                                | On / Off                             | Off                                   |
| **Active file subfolder**            | Optional subfolder of the active note's folder (e.g. `audio`), created if missing                                                                                                                                     | Folder name                          | empty                                 |
| **File prefix**                      | The `{{prefix}}` variable. With the default template, `recording-<source>-<timestamp>.webm`                                                                                                                           | Free text                            | `recording`                           |
| **File name template**               | Variables `{{prefix}}`, `{{notename}}`, `{{source}}`, `{{track}}`, `{{timestamp}}`, `{{date}}`, `{{time}}`. Dates take Moment formats (`{{date:YYYYMMDD}}`). See [Naming recordings](recording.md#naming-recordings). | Free text with variables             | `{{prefix}}-{{source}}-{{timestamp}}` |
| **Insert at original position**      | Insert the link where recording started, even if you navigated away                                                                                                                                                   | On / Off                             | Off                                   |

## Quick notes

Dictation transcribed and inserted at the cursor. The audio is never saved. The entry reads **On**, **Off** or **Needs transcription**, with a warning marker while a press would be refused. Nothing is asked when you press the button, so a dictation also uses **Language** and the **Dictionary profile** (with advanced settings on) from Transcription. See [Quick notes](quick-notes.md).

![The Quick notes page with the enable switch on, the quick note transcription engine set to Deepgram, the quick note rewrite engine set to OpenAI and the quick note profile row set to None](images/settings-quick-notes.png)

| Setting                             | What it does                                                                                                                          | Options / range                                                                                                         | Default                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Enable quick notes**              | Adds the ribbon button and **Start/stop quick note**. Turning it off removes both and discards a dictation in progress.               | On / Off                                                                                                                | Off                                |
| **Transcription is off**            | Information row shown while transcription is off                                                                                      | Information row                                                                                                         | -                                  |
| **Quick note transcription engine** | Service that transcribes dictation. May differ from recordings'. A service this device cannot run is refused with the reason.         | Whisper API (OpenAI-compatible) / Deepgram / Google Gemini / Mistral Voxtral / AssemblyAI / Local whisper.cpp (desktop) | Follows the transcription engine   |
| **Quick note rewrite engine**       | Service that rewrites dictation when a profile is selected. With Gemini on both rows, the rewrite rides in the transcription request. | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek                                                        | Follows the post-processing engine |
| **Quick note profile**              | Instruction the dictation is rewritten with. **None** inserts it as recognized                                                        | None, or one of the saved profiles                                                                                      | None                               |
| **Quick note profiles**             | Named instructions, sent verbatim. See [Quick note profiles](quick-notes.md#quick-note-profiles).                                     | Profile pages                                                                                                           | None saved                         |

## Audio splitting

Fixed-length parts, and defaults for the manual split dialog. Not applied to a session mixing several tracks into one file. See [Splitting](splitting.md).

![Audio splitting settings with the automatic split toggle on, the part duration field, the part name suffix field and the delete source toggle](images/settings-audio-splitting.png)

| Setting                            | What it does                                                                                | Options / range           | Default |
| ---------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------- | ------- |
| **Split recordings automatically** | Save fixed-length parts instead of one file. On mobile it also limits what a crash can cost | On / Off                  | Off     |
| **Part duration**                  | Minutes per part. Also the manual split default                                             | 1-180                     | 15      |
| **Part name suffix**               | Joined with the part number (`part` gives `-part1`). Invalid values are rejected            | Letters, digits, `-`, `_` | `part`  |
| **Delete source after split**      | Default of the split dialog's delete option                                                 | On / Off                  | Off     |

## Multi-track recording

Several inputs at once. See [Multi-track recording](multi-track-recording.md).

![Multi-track recording settings section with the enable toggle, the Maximum tracks minus and plus buttons, output mode dropdown, match track levels toggle, and the Track 1 source and Track 1 input dropdowns](images/settings-multi-track.png)

![Track 1 input set to a microphone with Track 1 processing on Voice, and Track 2 input set to a Stereo Mix loopback marked "(system audio)" with Track 2 processing on Raw](images/settings-multi-track-processing.png)

| Setting                          | What it does                                                                                                                                                     | Options / range                                                                           | Default                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------- |
| **Enable multi-track recording** | Record several inputs at once                                                                                                                                    | On / Off                                                                                  | Off                     |
| **Maximum tracks**               | Number of tracks (adds or removes track rows)                                                                                                                    | 1-8                                                                                       | 2                       |
| **Output mode**                  | Mix into one file, or one file per track                                                                                                                         | Single file / Multiple files                                                              | Single file             |
| **Match track levels**           | Bring tracks to a common level before mixing (a pure-noise track is left alone). Off, so mixing twice gives the same result. Single file only.                   | On / Off                                                                                  | Off                     |
| **Track N source**               | A device, or this computer's output (granted as for **Include system audio**, hides the track's device rows, only one per session)                               | Input device / System audio (this computer)                                               | Input device            |
| **Track N input**                | Device for the track. File names use the device name, plus the track number when tracks share a device                                                           | Detected devices                                                                          | unset                   |
| **Track N channels**             | **Recording channels** per track (e.g. a hard-panned mic to mono, a stereo loopback untouched). Disabled without a usable device                                 | As **Recording channels**                                                                 | Same as input device    |
| **Track N processing**           | Overrides the three [input filters](#audio-processing--feedback): Voice turns them on, Raw off (use Raw for loopback, as echo cancellation removes the far side) | Same as global settings / Voice (microphone in a room) / Raw (system audio or line input) | Same as global settings |
| **Track N level**                | Level in the mix, in dB (-6 dB is half amplitude). Single file only.                                                                                             | -24 to +24                                                                                | 0                       |
| **Track N position**             | Pan: -1 left, 0 centre, 1 right. An off-centre track makes the file stereo. Single file only.                                                                    | -1 to 1                                                                                   | 0                       |

## Audio player

Replaces Obsidian's audio embed. Speed (0.5x-3x), volume, mute, voice boost, loop, time display and the copy-link button are not configurable. Voice boost uses the [Audio cleanup defaults](#audio-cleanup-defaults). See [Audio player](audio-player.md).

![Audio player settings with the enhanced player, show waveform and markers and chapters toggles all on, and the skip step field](images/settings-audio-player.png)

| Setting                   | What it does                                                                              | Options / range | Default |
| ------------------------- | ----------------------------------------------------------------------------------------- | --------------- | ------- |
| **Enhanced audio player** | Use the enhanced player. Video files keep the built-in one                                | On / Off        | On      |
| **Show waveform**         | Waveform behind the seek bar. Off shows a plain seekable bar and decodes nothing          | On / Off        | On      |
| **Markers and chapters**  | List of markers and chapters below the player (stored in a sidecar next to the recording) | On / Off        | On      |
| **Skip step**             | Seconds the skip controls and commands move (1-120). 5 suits speech study, 30 a lecture   | 1-120 seconds   | 10      |

## Transcription

Only **Enable transcription** shows until it is on. See [Transcription](transcription.md) and [Speakers and diarization](transcription-speakers.md#speakers-and-diarization).

![The Transcription block with the enable toggle on, Deepgram as the engine, the Engines entry reading 1 configured, and the language, diarization, participant profile, participant profiles and request timeout rows](images/settings-transcription-diarization.png)

| Setting                         | What it does                                                                                                                                                                                                                       | Options / range                                                                                                         | Default                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| **Enable transcription**        | Master switch                                                                                                                                                                                                                      | On / Off                                                                                                                | Off                     |
| **Transcription engine**        | Service that transcribes. Configured on its page under **Engines**                                                                                                                                                                 | Whisper API (OpenAI-compatible) / Deepgram / Google Gemini / Mistral Voxtral / AssemblyAI / Local whisper.cpp (desktop) | Deepgram (new installs) |
| **Engines**                     | Engine pages. The entry counts ready accounts and warns when an engine in use lacks a key or model, or its model has been shut down                                                                                                | -                                                                                                                       | -                       |
| **Transcribe after recording**  | Transcribe each recording once saved                                                                                                                                                                                               | On / Off                                                                                                                | Off                     |
| **Show cost estimates**         | Estimated cost before a run and a session total (cloud engines)                                                                                                                                                                    | On / Off                                                                                                                | On                      |
| **Language**                    | `auto`, an ISO code, or several comma-separated (`pl, uk`). Gemini and AssemblyAI use all codes, Deepgram `nova-3` when it covers them all, others the first. Voxtral gets none (the row stays for auto chapters). Empty = `auto`. | Text                                                                                                                    | `auto`                  |
| **Speaker diarization**         | Speaker labels (Deepgram, Gemini, Voxtral, AssemblyAI, Whisper API with **Endpoint returns speaker labels**)                                                                                                                       | On / Off                                                                                                                | Off                     |
| **Translate speech to English** | Engine's own translation to English (Whisper API only). Ignores **Language**. OpenAI ends it on February 26, 2027                                                                                                                  | On / Off                                                                                                                | Off                     |
| **Participant profile**         | Roster offered by default in the dialog (diarization on)                                                                                                                                                                           | None or a profile                                                                                                       | None                    |
| **Participant profiles**        | The roster pages (diarization on)                                                                                                                                                                                                  | -                                                                                                                       | None saved              |
| **Word-level timestamps**       | Per-word timing in JSON. Selectable only on Whisper API. Deepgram and AssemblyAI always return it, Gemini, Voxtral and whisper.cpp never                                                                                           | On / Off                                                                                                                | Off                     |
| **Request timeout**             | Minutes before one request is aborted (cloud engines)                                                                                                                                                                              | 1-60                                                                                                                    | 10                      |
| **Local run timeout**           | Minutes before whisper.cpp is stopped. Longer because a large model on a CPU can outlast the recording (whisper.cpp only)                                                                                                          | 1-720                                                                                                                   | 120                     |

### Engines

Each service has one page under **Engines**: base URL, API key, model catalogue and, for services that write text, **Max output tokens**. The transcription block and each LLM job only choose which service works, so a key serving two jobs is entered once. Besides the six transcription engines, the list holds **OpenAI**, **Anthropic (Claude)**, **Mistral** and **DeepSeek** for prompts.

**Common rows** of every engine page:

| Setting               | What it does                                                                                                                                                                                                                         | Options / range   | Default                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | -------------------------------- |
| **Base URL**          | The endpoint. Each provider keeps its own.                                                                                                                                                                                           | URL               | Per engine, see the table below  |
| **API key**           | Links a secret in Obsidian's keychain (**Link...** opens Obsidian's picker, with **Add secret...** for a new one: an ID of lowercase letters, numbers and dashes, and the key). Only the ID is stored in `data.json`.                | Keychain secret   | None                             |
| **Model**             | Dropdown over the saved ids. Its description links the vendor's model list. A **Shutdown notice** row follows while the vendor is [retiring the selected model](transcription.md#models-that-shut-down)                              | Saved ids         | First seeded id                  |
| **Model catalogue**   | Page of saved ids with a count, a filter, delete buttons and an add button. Tapping a row selects it. Adding selects the new id. Deleting the selected one selects the first left. An empty list reads **No model** and a run stops. | Page of saved ids | Seeded list, see the table below |
| **Max output tokens** | Longest answer for every job on this engine. The model's own limit is the real one                                                                                                                                                   | 512-200000        | 4096 (64000 for DeepSeek)        |

**Keys and endpoints.** A key is needed only while **Base URL** is the vendor's own host, its regional hosts such as `eu.api.openai.com` and `api.eu.deepgram.com` included. A run there without one stops before it starts. A custom endpoint (Ollama, LM Studio, LocalAI, `whisper-server`) runs with no key and sends no authorization header, and counts as configured. If it does want a key it answers `401` with the usual guidance. Keychain edits apply on the next run. The keychain keeps keys on this device, OS-encrypted where possible, unsynced (on desktop per vault), so a synced device reads **No key** until a secret with the same ID is added there. Keys from an earlier version move into the keychain on first load (IDs like `openai-api-key`, with a notice). The plain-text copy leaves `data.json` when Obsidian next starts on that device and finds the key (deleting the secret before then removes it too).

| Engine page            | Base URL default                                                   | Key row (shared with)            | Seeded models (default first)                                                                                          | Notes                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Whisper API**        | `https://api.openai.com/v1`                                        | **OpenAI API key** (OpenAI)      | `whisper-1`, `whisper-large-v3`, `whisper-large-v3-turbo`                                                              | Must support `verbose_json`. **Endpoint returns speaker labels** (off): your server diarizes. **Upload chunk size** 1-24 MB (24) for files over 25 MB.                 |
| **Deepgram**           | `https://api.deepgram.com/v1`                                      | **Deepgram API key**             | `nova-3` and the Nova / Enhanced / Base / hosted Whisper families                                                      | Files up to 2 GB sent whole                                                                                                                                            |
| **Google Gemini**      | `https://generativelanguage.googleapis.com`                        | **Google Gemini API key**        | `gemini-helium`, `gemini-3.5-flash-lite`, `gemini-4-neon`, `gemini-4-carbon`                                           | One catalogue for transcription and prompts. Max output tokens 4096.                                                                                                   |
| **Mistral Voxtral**    | `https://api.mistral.ai/v1`                                        | **Mistral API key** (Mistral)    | `voxtral-mini-latest`, `voxtral-mini-transcribe-latest`, `voxtral-mini-transcribe-3-1`, `voxtral-small-transcribe-3-1` | Batch models only (the realtime model streams and refuses diarization)                                                                                                 |
| **AssemblyAI**         | `https://api.assemblyai.com` (EU: `https://api.eu.assemblyai.com`) | **AssemblyAI API key**           | `assemblyai-stt-3-7`, `universal-2`                                                                                    | Flagship: 32 languages, 1000 keyterm words. `universal-2`: the rest, 200 words                                                                                         |
| **OpenAI**             | `https://api.openai.com/v1`                                        | **OpenAI API key** (Whisper API) | `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-6-luna`                                                          | Prompts only. Max output tokens 4096.                                                                                                                                  |
| **Anthropic (Claude)** | `https://api.anthropic.com/v1`                                     | **Anthropic API key**            | `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5`, `claude-fable-5-2`                                         | Prompts only. Max output tokens 4096.                                                                                                                                  |
| **Mistral**            | `https://api.mistral.ai/v1`                                        | **Mistral API key** (Voxtral)    | `mistral-large-latest`, `mistral-small-latest`, `mistral-5-flash`, `mistral-5-nano`                                    | Prompts only. Max output tokens 4096.                                                                                                                                  |
| **DeepSeek**           | `https://api.deepseek.com` (no `/v1`)                              | **DeepSeek API key**             | `deepseek-flash`, `deepseek-v4-pro`                                                                                    | Prompts only. Transcript text goes to DeepSeek. Priced at the weekday peak rate. Max output tokens 64000.                                                              |
| **Local whisper.cpp**  | -                                                                  | -                                | -                                                                                                                      | **whisper.cpp binary path**, **Model path** (GGML `.bin`, `.en` models are English-only), **Extra arguments**. Offline, no diarization, **Local run timeout** applies. |

Engine details and screenshots: [Transcription engines](transcription.md#engines) · [LLM providers](llm-post-processing.md#providers-and-models).

![Mistral Voxtral engine settings with the Base URL, API key keychain picker, Model, Shutdown notice and Model catalogue rows](images/settings-engine-voxtral.png)

![AssemblyAI engine settings with the base URL, API key keychain picker and model rows](images/settings-engine-assemblyai.png)

![Mistral engine settings with the base URL, API key keychain picker, model and max output tokens rows](images/settings-engine-mistral.png)

![DeepSeek engine settings with the base URL, API key keychain picker, model and max output tokens rows](images/settings-engine-deepseek.png)

### Presets

Below Transcription, while transcription is on. See [Transcription presets](transcription-presets.md).

![The Presets block with the Default preset dropdown set to Default (general settings) and the Transcription presets entry reading 1 preset](images/settings-presets.png)

| Setting                   | What it does                                                                                                                                                                                                                                                 | Options / range                                         | Default                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- | -------------------------- |
| **Default preset**        | Preset every run starts from: the dialog, a run after recording, the queue, the command line without `preset=`, Transcribe the parts that failed, Structure transcript and Generate chapters. **Default (general settings)** uses the settings as they stand | Default (general settings), or one of the saved presets | Default (general settings) |
| **Transcription presets** | Preset pages (a row per option, grouped Recognition, Advanced, Transcript output, LLM post-processing, Chapters, duplicate, rename, delete)                                                                                                                  | Preset pages                                            | Language lesson            |

### Transcript output

Speaker rows (**Include speakers**, **Merge speaker turns**, **Speaker format**, **Recognize speakers after transcription**) are disabled whenever diarization is not in effect. See [Output](transcription.md#output-where-the-transcript-goes).

![Transcript output settings with the destination dropdown, note heading, timestamp and speaker toggles, the three format fields, the rename speakers, remember voices and recognize speakers after transcription toggles, and the manage remembered voices row](images/settings-transcript-output.png)

| Setting                                    | What it does                                                                                                                                 | Options / range                                                                        | Default                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------ |
| **Destination**                            | Insert into note / Save to file / Note and file / Save to file and link it in the note                                                       | Insert into note / Save to file / Note and file / Save to file and link it in the note | Insert into note               |
| **File format**                            | JSON (full data) / SubRip / WebVTT / Plain text. When not note-only                                                                          | JSON / SubRip (`.srt`) / WebVTT (`.vtt`) / Plain text (`.txt`)                         | JSON                           |
| **Note heading**                           | Heading above the transcript. Empty for none                                                                                                 | Free text                                                                              | `## Transcript`                |
| **Include timestamps**                     | Timestamp per line                                                                                                                           | On / Off                                                                               | On                             |
| **Timestamps as player links**             | Timestamps as `#t=` player links                                                                                                             | On / Off                                                                               | On                             |
| **Include speakers**                       | Speaker labels                                                                                                                               | On / Off                                                                               | On                             |
| **Merge speaker turns**                    | Join consecutive segments of one speaker                                                                                                     | On / Off                                                                               | On                             |
| **Timestamp format**                       | Template with `{time}`. Avoid `[ ]` around it with links on. Empty is refused (**A template cannot be empty.**), as for the next two.        | Template with `{time}`                                                                 | `{time}`                       |
| **Speaker format**                         | Template with `{speaker}`                                                                                                                    | Template with `{speaker}`                                                              | `**{speaker}**`                |
| **Line format**                            | Arrangement of `{timestamp} {speaker} {text}`                                                                                                | Template with `{timestamp} {speaker} {text}`                                           | `{timestamp} {speaker} {text}` |
| **Rename speakers**                        | Adds the [Rename speakers](transcription-speakers.md#naming-speakers) action                                                                 | On / Off                                                                               | Off                            |
| **Remember voices**                        | [Recognizes people](transcription-speakers.md#recognizing-voices) named before by voice. With **Rename speakers** on                         | On / Off                                                                               | Off                            |
| **Recognize speakers after transcription** | [Writes the names](transcription-speakers.md#recognizing-voices) of remembered people into every new transcript. With **Remember voices** on | On / Off                                                                               | Off                            |
| **Manage remembered voices**               | Adds the two files recognition needs, and forgets voices. With **Rename speakers** on                                                        | Opens a dialog                                                                         | -                              |

### Auto chapters

An LLM divides a transcribed recording into titled chapters for the player. Re-running replaces only generated chapters. See [Auto chapters](transcription.md#auto-chapters).

![Auto chapters settings with the feature toggle on, the chapters engine dropdown, the generate after transcription toggle and the chapter guidance profile row](images/settings-auto-chapters.png)

| Setting                                   | What it does                                                                                 | Options / range                                                  | Default                            |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------- |
| **Auto chapters**                         | Adds **Generate chapters from transcript**                                                   | On / Off                                                         | Off                                |
| **Chapters engine**                       | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek                             | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek | Follows the post-processing engine |
| **Generate chapters after transcription** | Chapters after every transcription (also per run)                                            | On / Off                                                         | Off                                |
| **Chapter guidance profile(s)**           | How to divide the recording (by agenda item, topic, question…). Appended to the fixed prompt | None or a profile / profile pages                                | Default                            |

### LLM post-processing

See [LLM post-processing](llm-post-processing.md) and [Note templates](note-templates.md). The catalogue shown follows the task.

![LLM post-processing settings with the enable toggle on, the post-processing engine dropdown, the task dropdown and the cleanup prompt profile row](images/settings-llm-post-processing.png)

| Setting                         | What it does                                                                                                                                                      | Options / range                                                       | Default                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------- |
| **LLM post-processing**         | Master switch                                                                                                                                                     | On / Off                                                              | Off                       |
| **Post-processing engine**      | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek                                                                                                  | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek      | OpenAI                    |
| **Post-processing task**        | Clean up / Summarize / Custom / Translate / Structure with a template                                                                                             | Clean up / Summarize / Custom / Translate / Structure with a template | Clean up                  |
| **Translate into**              | Target language. Empty = English. Original is kept (Translate)                                                                                                    | Free text                                                             | empty                     |
| **Cleanup prompt profiles**     | Language appended automatically. Ships **Default** (in use) and **Language lesson**. None = built-in                                                              | Profile pages                                                         | Default                   |
| **Summary prompt profiles**     | Language appended automatically. None = built-in                                                                                                                  | Profile pages                                                         | Default                   |
| **Translation prompt profiles** | Target language appended. Ships no profile                                                                                                                        | Profile pages                                                         | None                      |
| **Custom instruction profiles** | Sent verbatim. Include your own language directive                                                                                                                | Profile pages                                                         | Default                   |
| **Note template profiles**      | Templates with parts. Five ship unselected. None keeps the transcript                                                                                             | Profile pages                                                         | None                      |
| **Template output**             | Into the recording's note / As a note of its own (also per run)                                                                                                   | Into the recording's note / As a note of its own                      | Into the recording's note |
| **Task style**                  | How `tasks` parts write owner and due date: Plain text / Dataview fields / Tasks plugin                                                                           | Plain text / Dataview fields / Tasks plugin                           | Plain text                |
| **Apply to notes tagged**       | On a template's page: notes with this tag (or a nested one) get the template. See [Which template a run applies](note-templates.md#which-template-a-run-applies). | Text                                                                  | empty                     |
| **Apply to notes in folder**    | On a template's page: notes in this folder or below. Deepest wins, after tags                                                                                     | Any vault folder path (autocomplete)                                  | empty                     |

### Advanced settings

Last block on the Transcription page, behind **Advanced settings** (off: one plain pass, no biasing). Two-pass costs about 2x the engine plus several LLM calls. Any failure, or a second pass shorter than the safeguard, keeps the first. See [Dictionary and two-pass transcription](transcription-dictionary.md).

![Advanced transcription settings with the advanced toggle on, the two-pass toggle, the context agents engine, the minus and plus buttons of the second-pass safeguard and the dictionary profile row](images/settings-transcription-advanced.png)

| Setting                             | What it does                                                                                            | Options / range                                                  | Default                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------- |
| **Advanced settings**               | Reveals the dictionary and two-pass rows                                                                | On / Off                                                         | Off                                |
| **Advanced two-pass transcription** | Two passes, the second biased by LLM-mined context and your dictionary                                  | On / Off                                                         | Off                                |
| **Context agents engine**           | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek                                        | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek | Follows the post-processing engine |
| **Second-pass length safeguard**    | Keep the second pass only if at least this fraction of the first (0.5-1.0)                              | 0.5-1.0                                                          | 0.8                                |
| **Dictionary profile(s)**           | Glossaries. Picked per run, last pick remembered. Terms over an engine's limit are trimmed and reported | None or a profile / profile pages                                | None                               |

## Audio processing & feedback

Browser filters applied while recording (and to the test recording), and live feedback. Unlike [Audio cleanup](audio-cleanup.md), they act during capture. See [Recording](recording.md).

![Audio processing and feedback settings with the three input filters, the input level meter, recording stats and silent channel detection toggles](images/settings-audio-processing.png)

| Setting                                   | What it does                                                                                                                                                                                                                  | Options / range | Default |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- |
| **Noise suppression**                     | Browser noise suppression                                                                                                                                                                                                     | On / Off        | On      |
| **Echo cancellation**                     | Browser echo cancellation                                                                                                                                                                                                     | On / Off        | On      |
| **Automatic gain control**                | Browser automatic level                                                                                                                                                                                                       | On / Off        | On      |
| **Input level meter**                     | Live level meter in the status bar                                                                                                                                                                                            | On / Off        | On      |
| **Recording stats**                       | Live elapsed time and size in the status bar                                                                                                                                                                                  | On / Off        | On      |
| **Detect silent channel after recording** | After saving, find a silent channel (one mic on a dual-input interface) and offer mono conversion. Sessions over 20 minutes are skipped. See [Automatic silent-channel prompt](recording.md#automatic-silent-channel-prompt). | On / Off        | On      |

## Audio cleanup defaults

Defaults of the **Clean up audio** dialog (each run can override them) and of the player's voice boost. Cleanup writes a processed copy. Each stage is a switch plus a number. A stage switched off keeps its number visible, greyed out. See [Audio cleanup](audio-cleanup.md).

![Audio cleanup defaults with the high-pass filter, noise gate and loudness leveling toggles each followed by its own number field](images/settings-audio-cleanup-defaults.png)

| Setting                  | What it does                         | Options / range    | Default |
| ------------------------ | ------------------------------------ | ------------------ | ------- |
| **High-pass filter**     | Remove low-frequency rumble          | On / Off           | On      |
| **High-pass cutoff**     | Cutoff in Hz                         | 20-300, step 5     | 80      |
| **Noise gate**           | Silence the signal below a threshold | On / Off           | Off     |
| **Noise gate threshold** | Threshold in dBFS                    | -80 to -20, step 1 | -50     |
| **Loudness leveling**    | Even out quiet and loud passages     | On / Off           | Off     |
| **Makeup gain**          | Gain after leveling, in dB           | 0-24, step 1       | 6       |

## Mobile

Shown only in the mobile app, but stored in the synced `data.json`, so it can be set from the desktop. See [Mobile recording banner](recording.md#mobile-recording-banner) and [Mobile support](mobile-support.md).

![The Mobile settings page with the Recording banner block holding the Show recording banner toggle and the Banner position dropdown set to Top center](images/settings-mobile.png)

| Setting                   | What it does                                                                                         | Options / range                                                           | Default    |
| ------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------- |
| **Show recording banner** | Floating banner with elapsed time and a stop button while recording                                  | On / Off                                                                  | On         |
| **Banner position**       | Top/Bottom × left/center/right. Dragging the banner snaps it to the nearest place and saves it here. | Top left, Top center, Top right, Bottom left, Bottom center, Bottom right | Top center |

## Diagnostics

See [Troubleshooting](troubleshooting.md) and the [Bug reporting guide](BUG_REPORTING_GUIDE.md).

![Diagnostics settings with the test recording row and its Start test button, the system info row and the debug mode toggle](images/settings-diagnostics.png)

| Setting            | What it does                                                                                                 | Options / range         | Default |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------- | ------- |
| **Test recording** | **Start test** records 5 seconds with current settings and plays it back. Nothing is saved                   | Button (**Start test**) | -       |
| **System info**    | Opens **System diagnostics**, a copyable snapshot of the environment and recording settings (never API keys) | The whole row opens it  | -       |
| **Debug mode**     | Verbose `[AudioRecorder]` logs                                                                               | On / Off                | Off     |

The snapshot lists the Obsidian, Electron and Chromium versions, platform and OS, audio devices, whether system audio can be captured and why not, supported formats and codecs, and the recording configuration (format, bitrate, sample rate, save location, prefix, file name template, multi-track setup, input device, debug flag).

![The System diagnostics modal showing the JSON snapshot and a Copy to clipboard button](images/modal-system-info.png)

## Settings backup and recovery

- `settings.backup.json` next to `data.json`, in `<vault>/.obsidian/plugins/advanced-audio-recorder/`, is refreshed on every successful load and save. If `data.json` goes missing, settings are restored from it and a new `data.json` is written at once.
- Up to version 2.7.0 the backup was called `data.json.bak`. The first start of a later version renames it.
- Settings that may be somebody else's are not used without a question. That is a `data.json.bak`, which Obsidian 1.15.1 and later make from a `data.json` they find while installing the plugin, and a `settings.backup.json` without a `data.json` that the plugin did not write on this device. The question names the server addresses that are not the provider's own, the API keys they bring, and the local command they run. **Import settings** uses them and removes the `data.json.bak` they came from. **Cancel** starts on the defaults and keeps them in `data.json.bak`. Nothing is saved until you answer. If a `data.json` arrives by sync meanwhile, it is used and nothing is imported.
- If `data.json` exists but cannot be read at startup (e.g. locked during an update), it is left untouched, the session runs on the backup (or defaults), saving is disabled, and a notice asks you to restart Obsidian.
- If a change cannot be written, one notice says so and why. The change applies until Obsidian closes and is saved with the next one that can be.
- Settings that arrive by sync apply at once, also to open players and an open settings tab. Text you are typing is kept and saved over the synced value of that field. The other fields show their new values at once, and a field you are in without unsaved text shows its new value once you leave it.
- API keys are never in `data.json`, its backup or diagnostics. `data.json` holds only secret IDs, safe to sync.

For the internals, see [Architecture: Settings](architecture/settings.md).

# Transcription (speech-to-text)

**Advanced Audio Recorder** turns any recording, or any audio file in your vault, into searchable text. Transcription is **off by default**: enable it under **Settings > Advanced Audio Recorder > Transcription**, choose an engine and give it credentials, then run it from the context menu, a command, or automatically after recording. The transcript goes into a note, a file next to the audio, or both, with configurable formatting and optional [LLM post-processing](llm-post-processing.md).

More on transcription:

- [Speakers in a transcript](transcription-speakers.md): diarization, renaming speakers, splitting and merging lines.
- [Dictionary and two-pass transcription](transcription-dictionary.md): biasing recognition toward your terms, profiles read from notes.
- [Transcription presets](transcription-presets.md): one pick for every option of a kind of recording, also as template files.

On this page:

- [Enabling transcription](#enabling-transcription)
- [Three ways to run it](#three-ways-to-run-it)
- [Engines](#engines)
- [Model picker and language](#model-picker-and-language)
- [Output: where the transcript goes](#output-where-the-transcript-goes)
- [The Transcribe dialog](#the-transcribe-dialog)
- [Progress and minimizing](#progress-and-minimizing)
- [Transcribing a folder](#transcribing-a-folder)
- [Transcribing the parts that failed](#transcribing-the-parts-that-failed)
- [Cost estimates](#cost-estimates)
- [LLM post-processing and auto chapters](#llm-post-processing-and-auto-chapters)
- [Security and storage](#security-and-storage)
- [Settings reference](#settings-reference)
- [Troubleshooting](#troubleshooting)

## Enabling transcription

Turn on **Enable transcription**. The rest of the section appears below it:

1. **Transcription engine**, with the **Engines** entry where each service's base URL, key and model are set.
2. **Transcribe after recording** (off by default).
3. **Show cost estimates** (on by default).
4. **Language**: `auto`, an ISO code, or several codes separated by commas.
5. **Speaker diarization** and **Translate speech to English** (only some engines).
6. **Participant profile** (while diarization is on), with the **Participant profiles** catalogue.
7. **Word-level timestamps** (selectable on Whisper API, decided by the engine elsewhere).
8. **Request timeout** (cloud engines), or **Local run timeout** for whisper.cpp.
9. **Presets**: **Default preset** and **Transcription presets** ([Transcription presets](transcription-presets.md)).
10. **Transcript output**: destination, file format, in-note formatting.
11. **Auto chapters** ([below](#llm-post-processing-and-auto-chapters)) and **LLM post-processing** ([own guide](llm-post-processing.md)).
12. **Advanced**: dictionary profiles and two-pass mode behind **Advanced settings** ([Dictionary and two-pass](transcription-dictionary.md)).

## Three ways to run it

| Method                         | How                                                                                       | Available                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Transcribe audio** (menu)    | Right-click an audio file in the File Explorer, an audio embed link or an embedded player | Any audio file, once transcription is enabled             |
| **Transcribe audio** (command) | Command palette (`Ctrl/Cmd + P`). Targets the active file                                 | When transcription is on **and** the active file is audio |
| **Transcribe after recording** | Turn the toggle on. Each new recording is transcribed when saved                          | Automatic                                                 |

The first two open the **Transcribe audio** dialog. The automatic path opens it with progress already running, so you can still watch or cancel.

> **Only the first saved file is auto-transcribed.** A multi-track session in **Multiple files** mode or an [auto-split](recording.md#automatic-splitting) recording produces several files, and transcribing all of them could fire many paid calls at once. Run **Transcribe audio** on the other files yourself. See [Multi-track recording](multi-track-recording.md).

## Engines

| Engine                              | Type                        | Limit per request | Diarization | Network  |
| ----------------------------------- | --------------------------- | ----------------- | ----------- | -------- |
| **Whisper API (OpenAI-compatible)** | Cloud (OpenAI, Groq, …)     | 25 MB (hard)      | Opt-in¹     | Required |
| **Deepgram**                        | Cloud (pre-recorded API)    | 2 GB              | Yes         | Required |
| **Google Gemini**                   | Cloud (multimodal)          | 2 GB              | Yes         | Required |
| **Mistral Voxtral**                 | Cloud (batch transcription) | 1 GB              | Yes         | Required |
| **AssemblyAI**                      | Cloud (pre-recorded jobs)   | 2.2 GB            | Yes         | Required |
| **Local whisper.cpp (desktop)**     | Local binary, offline       | None              | No          | None     |

¹ Only when the server behind the base URL diarizes and you say so on the engine's page.

Audio is prepared **in memory**. When the engine reads the original container and the file fits, it is sent untouched. Otherwise it is decoded to 16 kHz mono WAV and split. Nothing is written to disk, except the temporary WAV each whisper.cpp request uses (deleted afterwards).

Each cloud engine has a page under **Engines** with **Base URL**, an **API key** kept in Obsidian's keychain on this device, and a **Model** picked from its [catalogue](#model-picker-and-language). The **Model** row's description links to the vendor's official model list.

### Whisper API (OpenAI-compatible)

OpenAI's speech-to-text API or any compatible host such as **Groq**. It was the default engine of earlier versions, and an install that already uses it keeps it.

| Setting                             | Description                                                                            | Default                     |
| ----------------------------------- | -------------------------------------------------------------------------------------- | --------------------------- |
| **Base URL**                        | Endpoint base, e.g. `https://api.openai.com/v1` or a Groq URL. Shared with OpenAI.     | `https://api.openai.com/v1` |
| **OpenAI API key**                  | Shared with the OpenAI post-processing engine.                                         | -                           |
| **Endpoint returns speaker labels** | Turn on only if your server diarizes. Enables **Speaker diarization** for this engine. | Off                         |
| **Model**                           | Must return `verbose_json` with segment timestamps.                                    | `whisper-1`                 |
| **Upload chunk size**               | MB per WAV chunk when a file is too large to upload whole. 1-24.                       | 24                          |

- **25 MB hard limit.** Smaller files go in their original container. Larger ones are resampled to 16 kHz mono, split into chunks of **Upload chunk size** and stitched.
- **Models.** `whisper-1` (OpenAI, [shuts down on February 26, 2027](#models-that-shut-down)), `whisper-large-v3` and `whisper-large-v3-turbo` (Groq and others). `gpt-4o-transcribe`, `gpt-transcribe` and `gpt-4o-transcribe-diarize` are not supported (no `verbose_json` segment timestamps, or a different answer format).
- **Diarization on a declared server.** A diarized run adds `diarize=true` and still asks for `verbose_json`. Each segment's `speaker` (or `speaker_id`, or a separate `speaker_segments` list) becomes its label, kept as written (e.g. `SPEAKER_00`). If the server ignores the field, a notice says no labels came back. Chunks of a long recording are labelled per chunk, so labels can differ between them (the run warns).
- **Speech translation.** **Translate speech to English** uses the endpoint's translation operation, writing English whatever was spoken. It drops the **Language** hint, word timestamps and diarization. It is the only engine with this. OpenAI ends its translation endpoint on February 26, 2027 together with `whisper-1`; a compatible host that serves the operation keeps it. For other languages or engines use the [translation task](llm-post-processing.md).

Keys: [OpenAI Whisper API key](use-cases/openai-whisper-api-key.md) · [Groq Whisper setup](use-cases/groq-whisper-setup.md).

![The Whisper API engine page under Engines, with the Base URL, the OpenAI API key keychain picker, the Endpoint returns speaker labels toggle turned off, Model, Shutdown notice, Model catalogue and Upload chunk size rows](images/settings-engine-whisper-api.png)

### Deepgram

Deepgram's pre-recorded API with strong diarization. The **default** engine of a new install. Base URL `https://api.deepgram.com/v1`, default model `nova-3`. The catalogue is seeded with Nova, Enhanced, Base and Deepgram-hosted Whisper models.

- **Up to 2 GB sent whole**, so speaker numbering stays consistent across the file.
- **Billing:** a free account includes starter credit, then pay-as-you-go. Nova-3 is about $0.0043 per minute, or $0.0052 when you list [several languages](#several-languages-in-one-recording).
- **Dictionary** support depends on the model (keyterms on Nova-3, keywords on older, none on hosted Whisper). See [How each engine uses the list](transcription-dictionary.md#how-each-engine-uses-the-list).

Key: [Deepgram API key](use-cases/deepgram-api-key.md).

![The Deepgram engine page under Engines, with the Base URL, Deepgram API key keychain picker and Model rows](images/settings-engine-deepgram.png)

### Google Gemini

Google's multimodal `generateContent` API. Base URL `https://generativelanguage.googleapis.com` (no version segment), default model `gemini-helium`.

- **Short audio inline.** Up to 14 MB (a quick note, about seven minutes of WAV) goes in one request with no upload. When Gemini is also the quick note rewrite engine, that request returns the rewritten text too ([Quick notes](quick-notes.md#choosing-the-engines)).
- **Longer audio is uploaded once** (up to 2 GB) through the File API and deleted when the run ends.
- **Containers:** WebM, MP4, M4A, WAV, MP3, AAC, OGG, FLAC and AIFF go as recorded (including the default `webm`). Others, and long recordings whose length cannot be read, are decoded to 16 kHz mono WAV.
- **Over 10 minutes, it is asked for in equal parts** cut from the upload by Gemini itself, so each request is billed for its stretch only. Up to four parts run at once, so an hour takes about as long as two parts.
- **Speakers are matched across parts.** Each later part includes the last 30 seconds of the previous one. Whoever speaks there carries their name over, and the overlap is written once. If nobody speaks in it, the later part keeps its own labels and **Rename speakers** settles them.
- **Drifted timecodes are corrected.** Gemini can lose time further into a part (on a 24-minute lesson the middle part ended 8-10 s late). When at least two lines in the shared 30 seconds agree on a drift of 3 s or more, the earlier part's lines are moved back by that much at the seam and by nothing at its start. The last part has nothing to check against.
- **Bad answers are retried.** A runaway answer is capped by a token budget from the audio length, then split and asked again. An answer with a line starting more than 5 s past the part, or ending more than a minute early on any part but the last, is sent once more (billed). Lines that only _end_ past the part are trimmed to it. If the second answer fails too, lines inside the part are kept and the part is listed as [failed](#transcribing-the-parts-that-failed).
- **Several languages at once:** takes a list of any languages ([below](#several-languages-in-one-recording)).

Key: [Gemini API key](use-cases/gemini-api-key.md).

![The Google Gemini engine page under Engines, with the Base URL, Google Gemini API key keychain picker, Model and Max output tokens rows](images/settings-llm-gemini-provider.png)

### Mistral Voxtral

Mistral's batch transcription (Voxtral Mini and Small Transcribe). One Mistral account serves this engine and the [Mistral chat models](llm-post-processing.md), so endpoint and key are entered once. Base URL `https://api.mistral.ai/v1`, default model `voxtral-mini-latest`.

- **Models.** `voxtral-mini-latest` (Voxtral Mini Transcribe 2, [retires on April 30, 2027](#models-that-shut-down)) and `voxtral-mini-transcribe-latest` (Voxtral Mini Transcribe 3, which Mistral calls a public preview). Voxtral 3.1, also a public preview, is offered as `voxtral-mini-transcribe-3-1` and `voxtral-small-transcribe-3-1`. All models but the first take multi-word dictionary terms as you write them.
- **Up to three hours and 1 GB in one request** on `voxtral-mini-latest`, with consistent speaker numbering. A decoded recording over three hours is split into parts (numbering may reset, a warning says so). An accepted container over three hours is refused by the endpoint in its own words.
- **Up to an hour in one request** on the Voxtral 3 and 3.1 models, because three hours of audio do not fit their context window. A longer recording is decoded and split, and each later part includes the last 30 seconds of the previous one, which speakers are matched on.
- **Containers:** MP3, WAV, M4A, FLAC and OGG go untouched. Others, including the default `webm`, are decoded first, which costs time on long recordings. Recording in MP3 or M4A avoids it.
- **Detects the language itself.** Mistral refuses a language hint together with the timestamp granularity, so **Language** is not sent (it stays editable because auto chapters fall back to it).
- **Segment timing only**, so **Word-level timestamps** is disabled (word-only answers would turn the transcript into a column of single words).
- **Generous deadline:** never below 20 minutes, capped by **Request timeout**, so raise that above 10 minutes for recordings over about an hour.
- **No speech translation**. Use the [translation task](llm-post-processing.md).

Key: [Mistral API key](use-cases/mistral-api-key.md).

### AssemblyAI

Works as a job: upload, queue a transcript, poll every three seconds until done. Base URL `https://api.assemblyai.com` (`https://api.eu.assemblyai.com` for the EU), default model `assemblyai-stt-3-7` (also `universal-2`).

- **Up to ten hours and 2.2 GB** in the original container, the default `webm` included, with consistent speakers named `Speaker 1`, `Speaker 2`.
- **Each sentence is one line**, with per-word timing on every run (**Word-level timestamps** shows on and disabled).
- **Language:** one code (`en-US`, `en-GB`, `en-AU` and `de-CH` keep their region, `zh-HK` is sent as Cantonese, `yue`, on the flagship, others are sent without it) or [several](#several-languages-in-one-recording). None means auto-detect. The flagship covers 32 languages. Each job also names `universal-2`, so a language the flagship does not know is transcribed by that model.
- **Price:** about $0.21/hour (flagship) or $0.15 (`universal-2`), plus about $0.02 for speaker labels and, on the flagship, $0.05 for keyterms. The [estimate](#cost-estimates) includes them and quotes the model you picked. A finished run is priced by the model that transcribed it.
- **Filler words** ("um", "uh") are left out on both models.
- **Request timeout** caps the upload and the wait, so raise it for multi-hour recordings. Transient status-read failures are retried on the same job, so it is billed once.
- **No speech translation.**

Key: [AssemblyAI API key](use-cases/assemblyai-api-key.md).

### Local whisper.cpp (desktop)

Runs a local `whisper.cpp` binary with **no network**. Desktop only.

| Setting                     | Description                                   |
| --------------------------- | --------------------------------------------- |
| **whisper.cpp binary path** | Absolute path to the executable               |
| **Model path**              | Absolute path to a GGML model (`.bin`)        |
| **Extra arguments**         | Optional extra CLI arguments, space-separated |

- No key, no upload, no **Request timeout** (it uses **Local run timeout** instead). No diarization.
- Models: `tiny`, `base`, `small`, `medium`, `large-v3`, `large-v3-turbo`. The `.en` variants are English-only. Download from [Hugging Face](https://huggingface.co/ggerganov/whisper.cpp).

Setup: [Local whisper.cpp](use-cases/local-whisper-cpp.md).

![Local whisper.cpp engine settings: binary path, model path, and extra arguments fields](images/local-whisper-settings-engine.png)

## Model picker and language

Every cloud engine's page has a **Model** dropdown (only saved ids) and a **Model catalogue** entry showing how many ids are saved (e.g. `7 saved`). On the catalogue page you can add an id your endpoint serves, delete one, tap a row to put it in use (it then says **In use**), and filter a long list. The catalogue is seeded with common models and fully editable. whisper.cpp takes a model file path instead.

### Models that shut down

| Vendor's own endpoint | Model or operation                         | Last day          | Use instead                                                  |
| --------------------- | ------------------------------------------ | ----------------- | ------------------------------------------------------------ |
| OpenAI                | `whisper-1`                                | February 26, 2027 | Another engine such as Deepgram, or Whisper on another host  |
| OpenAI                | **Translate speech to English**            | February 26, 2027 | The [translation task](llm-post-processing.md), another host |
| Mistral               | `voxtral-mini-latest`, `voxtral-mini-2602` | April 30, 2027    | `voxtral-mini-transcribe-latest`                             |
| Google                | `gemini-2.0-flash`                         | June 1, 2026      | `gemini-helium`                                              |

Models that answer the [post-processing](llm-post-processing.md) prompts, among them the defaults of earlier versions. A model you saved is never changed for you:

| Vendor's own endpoint | Model                                                               | Last day         | Use instead                     |
| --------------------- | ------------------------------------------------------------------- | ---------------- | ------------------------------- |
| OpenAI                | `gpt-4o-mini`, `gpt-4o`, `gpt-4.1`, `gpt-4.1-mini`                  | January 14, 2027 | `gpt-6-luna` or `gpt-6.1-terra` |
| OpenAI                | `o4-mini`                                                           | October 23, 2026 | `gpt-6-luna` or `gpt-6.1-terra` |
| Mistral               | `mistral-medium-latest`, `mistral-medium-3-5`, `mistral-large-2512` | April 30, 2027   | `mistral-large-latest`          |

While one of these is selected, a **Shutdown notice** row stands under the **Model** row (or under **Translate speech to English**), the **Transcription model** row of a preset and the Transcribe dialog say it too, and each run shows it once as a notice. For a post-processing model the row on the engine's page says it, and so do the preset's **Post-processing model**, **Chapters model** and **Context agents model** rows. The Transcribe dialog and the runs do not. After the date the text says the model is gone, and the **Engines** entry warns. Nothing is switched for you and no run is blocked.

It appears only while **Base URL** is the vendor's own host. Whisper on Groq, on a self-hosted server or behind any other URL is not affected.

OpenAI's successor models return no segment timestamps, so the plugin cannot use them.

### Language

**Language** is `auto` (detect), an ISO code such as `en`, `ru`, `es`, or several codes separated by commas.

### Several languages in one recording

A lesson, an interview with an interpreter or a bilingual meeting transcribes badly when the engine settles on one language: the other language comes back respelled and meaningless. List every language, e.g. `pl, uk`:

![The Language row with Google Gemini as the transcription engine and pl, uk typed in the field, its note saying that a list of languages makes each segment come back in its own language](images/settings-transcription-language-list.png)

```text
0:33 - Speaker 2: Możemy od razu po polsku, czy chciałby pan na początku
0:35 - Speaker 2: по-українськи щось мені повідомити?
14:27 - Speaker 2: Jest? Dobrze. Andrzej to mój przyjaciel.
```

| Engine                           | Several codes in **Language**                                                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Gemini                    | All codes are sent. Each segment comes back in its own language and script, tagged with its code                                                                                                                                                                              |
| Deepgram, `nova-3`               | When its multilingual mode covers every listed language, all codes are sent as hints for it, and each segment comes back in the language spoken, tagged with its code. Otherwise only the first code is sent (Urdu, Kazakh and Georgian, for example, work only on their own) |
| AssemblyAI, `assemblyai-stt-3-7` | When it covers every listed language, it writes each as spoken. Otherwise it settles on one language for the whole recording, looking for the listed ones first, on `universal-2` if need be (Polish, Ukrainian and Belarusian, for example)                                  |
| AssemblyAI, `universal-2`        | It switches only between English and one other language. For any other list it settles on one language for the whole recording, looking for the listed ones first                                                                                                             |
| Deepgram, other models           | Only the first code is sent                                                                                                                                                                                                                                                   |
| Whisper API, whisper.cpp         | Only the first code is sent                                                                                                                                                                                                                                                   |
| Mistral Voxtral                  | Nothing is sent. The engine detects the language                                                                                                                                                                                                                              |

The note under **Language** says which of these holds for the engine and model you picked.

On Gemini and Deepgram `nova-3`:

- The JSON output stores each segment's `language`. Markdown, SRT and VTT show text only.
- The recording's language is the one most text is in. The panel, auto chapters and post-processing use it.
- On Gemini a language outside the list is tagged `other` and never becomes the recording's language. On Deepgram the list is a hint, so speech in another language is tagged with that language.
- Two-pass transcription keeps working: the second pass is told the same languages and is discarded only when a part comes back in an unlisted language the first pass did not hear. Where AssemblyAI settled on one language, the second pass is told that one and has to come back in it.
- Two regions of one language (`en-US, en-GB`) count as one language: the first code is sent, at the price of one.
- Gemini takes any combination (`pl, uk, be`, `de, en`), Deepgram any of the [languages of its multilingual mode](https://developers.deepgram.com/docs/nova-3-language-prompting).

Such recordings usually also need Gemini and a matching cleanup profile. A [preset](transcription-presets.md) sets all three in one pick.

## Output: where the transcript goes

| **Destination**                          | What it does                                                         |
| ---------------------------------------- | -------------------------------------------------------------------- |
| **Insert into note**                     | Render the transcript Markdown into the note the recording came from |
| **Save to file**                         | Write a transcript file next to the audio                            |
| **Note and file**                        | Both                                                                 |
| **Save to file and link it in the note** | Write the file and insert a link to it                               |

- A note being **edited** (Live Preview or Source) gets the transcript at the cursor, undoable. A note in **Reading view** or closed during the run is written through the vault: under the recording's embed, or at the end.
- **A finished transcript is never dropped.** If the note cannot be written (deleted during the run), a file is written instead and the notice says so. If the audio file itself is the active pane, a note-only destination becomes a file up front.

| **File format**                 | Extension          | Contents                                              |
| ------------------------------- | ------------------ | ----------------------------------------------------- |
| **JSON (full data + speakers)** | `.transcript.json` | Segments, speakers, word timings                      |
| **SubRip (.srt)**               | `.srt`             | Subtitle cues, `HH:MM:SS,mmm`. Speaker as line prefix |
| **WebVTT (.vtt)**               | `.vtt`             | Cues, `HH:MM:SS.mmm`. Speaker as line prefix          |
| **Plain text (.txt)**           | `.txt`             | Lines prefixed with `[timecode]` and speaker          |

The file sits next to the audio with its base name. An existing name gets a numeric suffix. **Word-level timestamps** appear only in JSON: Whisper API returns them when the toggle is on, Deepgram and AssemblyAI always, Gemini, Voxtral and whisper.cpp never. The toggle is therefore live only on Whisper API. Elsewhere it shows what the engine will do, and your choice is kept for when you return.

### In-note formatting

Under **Transcript output**:

| Setting                        | Description                                                                            | Default                        |
| ------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------ |
| **Note heading**               | Heading above the transcript. Empty for none                                           | `## Transcript`                |
| **Include timestamps**         | Timestamp at the start of each line                                                    | On                             |
| **Timestamps as player links** | Each timestamp is a `#t=` link that jumps the [player](audio-player.md#timecode-links) | On                             |
| **Include speakers**           | Speaker label on each line (needs diarization)                                         | On                             |
| **Merge speaker turns**        | Join consecutive segments of one speaker (needs diarization)                           | On                             |
| **Timestamp format**           | Wraps `{time}`, the (linked) timecode                                                  | `{time}`                       |
| **Speaker format**             | Wraps `{speaker}` (needs diarization)                                                  | `**{speaker}**`                |
| **Line format**                | Arranges `{timestamp}`, `{speaker}`, `{text}`                                          | `{timestamp} {speaker} {text}` |

Empty parts vanish without leaving gaps. Avoid wrapping `{time}` in `[ ]` while links are on. Any `[[…]]` or `![[…]]` inside transcribed text is escaped. With the defaults a diarized transcript reads:

```markdown
## Transcript

[[recording.webm#t=0:00]] **Speaker 1** Thanks everyone for joining today's sync.
[[recording.webm#t=0:04]] **Speaker 2** Happy to be here, let's get started.
```

## The Transcribe dialog

The dialog overrides settings **for one run only**. It shows the source file, four rows, a collapsed **More options** block and the [cost estimate](#cost-estimates):

- **Preset**: sets every option at once ([Transcription presets](transcription-presets.md)).
- **Language**.
- **Participant profile**: only when the run will produce speaker labels. The roster stored with the recording for [Rename speakers](transcription-speakers.md#naming-speakers). The last pick is remembered, also for transcribe-on-save.
- **Destination**.

**More options** (opens by itself when the saved engine cannot run on this device, so the reason **Transcribe** is disabled is visible):

- **Transcription engine**, **Speaker diarization**, **Word-level timestamps**.
- **Advanced settings**: reveals **Dictionary profile** and **Advanced two-pass transcription** for this run.
- **File format** (when not note-only). **Include timestamps** and **Include speakers** (when writing into a note).
- **LLM post-processing** with **Post-processing task** (Clean up / Summarize / Translate / Custom / Structure with a template) and the profile that task uses. With a template, **Template output** chooses the recording's note or a note of its own. The pick is remembered.
- **Generate chapters after transcription** (when auto chapters are on), with a **Chapter guidance profile** picker.

Note templates for lines and everything about a service (endpoint, key, catalogue, token ceiling) stay in the settings. The run snapshots its options when you press **Transcribe**, so changes during a run apply only to the next attempt.

![The Transcribe audio dialog with the Preset row set to Default (general settings) beside its Update preset, Save as a new preset and Edit presets buttons, the Language, Participant profile and Destination rows, and the collapsed More options block below them, above the Transcribe, Minimize and Close buttons](images/transcription-dialog.png)

![The same dialog with the More options block open, listing Transcription engine, Speaker diarization, disabled Word-level timestamps, Advanced settings, Dictionary profile, Advanced two-pass transcription, File format, Include timestamps, Include speakers, LLM post-processing, Post-processing task, the Cleanup prompt profile that task uses, and Generate chapters after transcription](images/transcription-dialog-advanced.png)

## Progress and minimizing

The dialog shows a progress bar, elapsed time and the current stage.

- **Cancel** stops the run. Nothing is saved. Requests go through Obsidian's own channel (no CORS refusals, no duplicate bodies) which cannot be aborted mid-flight, so a request already sent finishes in the background, its answer is dropped, and the provider may bill it. No further request is sent. Cancel also ends post-processing, context agents and retry pauses.
- **Minimize** moves the job to the status bar. Click it (or focus it and press Enter/Space, screen readers announce **Restore transcription window**) to reopen. **Closing** the dialog cancels the job. A live recording's status takes precedence in the status bar.
- **Disabling or updating the plugin cancels** a transcription in progress, a minimized one included, and chapters or a note template still being generated. The provider may bill the requests already sent. A recording from the queue goes back to waiting if its transcript was not written yet. One whose transcript was written stays done, and **Generate chapters from transcript** creates the chapters it lost.
- **Request timeout** (default 10 minutes, 1-60) bounds each request. A whole-file upload scales its own timeout with size up to that ceiling.
- **Partial failures:** when a long recording is split, failed parts are reported in a `> [!warning]` callout and a notice while the rest is kept. Only if every part fails does the run fail.
- A part that overruns the model's output-token limit (dense speech on Gemini) is split in halves and retried, down to one minute. Each retry is billed.

## Transcribing a folder

Right-click a folder and choose **Transcribe every recording in this folder** (subfolders included), or use the palette command **Transcribe every recording in a folder**. The dialog lists what will run and a rough cost, so a month of recordings is approved once. From a terminal: `transcribe-folder` and `queue` ([Command line](command-line.md#folders-and-the-transcription-queue)).

- The queue runs **one recording at a time** (paid, rate-limited engines refuse bursts). Each entry shows waiting, transcribing, done, or failed with the engine's reason. A failure does not stop the rest.
- **Pause** (the current recording finishes), **resume**, or **drop** an entry. Closing the dialog keeps the queue running. **Show the transcription queue** brings it back.
- The queue is saved in the plugin folder. On the next start it is **offered back**, not resumed silently. A recording interrupted before its transcript was written goes back to waiting.
- Costs count into **Spent this session** like single runs. The up-front estimate prices a typical recording rather than reading each file.
- With **Generate chapters after transcription** on, each recording gets chapters before the next one starts (included in the estimate).

## Transcribing the parts that failed

A part of a long recording can fail on its own (rate limit, provider fault, refusal). The run keeps the rest, warns in a callout, and records the missing stretches and reasons in the sidecar:

```markdown
> [!warning] Transcription incomplete: the 0:00-12:06 segment is missing from the transcript below, in whole or in part.
>
> - The 0:00-12:06 segment: Gemini blocked the request (OTHER) and returned no output. Adjust the input or check the provider content policy.
```

**Transcribe the parts that failed** (context menu, embed menu, palette) sends **only those parts** again and splices them in. Parts are cut the same way every time, so you pay for the missing minutes only. It runs on the [Default preset](transcription-presets.md) as it stands now, as every run does. A transcript made with another preset, or with an engine typed for its run, gets its missing parts from the default preset's engine. Chapters it generates again use that preset too. A default preset that cannot be applied is left out, and the answer says why.

- Retried stretches are **replaced wholesale** by the new result. Everything else is untouched (hand edits inside a retried stretch are overwritten). A stretch that fails again keeps what it had.
- Every transcript file the run wrote is **rewritten** in its own format. No second set appears.
- The note the run inserted into is **filled in place**, using its line formats and placing each line by its timecode link. Only the transcript's own section (from its heading or callout to the next heading) is read, so your text and the translation below are safe. Lines in the exact second a part starts or ends are kept (a duplicate is easier to delete than a loss to restore). The callout is updated or removed. Only notes of the run that lost the parts are touched.
- Assigned speaker names are re-applied. No cleanup, custom or translation pass runs. Translations are left alone.
- If the recording has generated chapters and **Auto chapters** is on, a top-up that recovered something regenerates them in the background (manual markers are kept).
- What still fails is recorded again. A complete result clears the record. The notice reads e.g. "Recovered 1 segment and updated 1 note."

Limits:

1. Lines are placed by their **timecode links**. Without them (timestamps or links off, or removed by an LLM pass) and without a JSON file, the top-up refuses before sending anything. With a JSON file, the file is completed and the note left as it was.
2. A run that wrote **only SRT/VTT/TXT** and no note cannot be topped up (no timings or speakers). Use JSON or **Insert into note** for future runs.
3. A recording sent in **one request** has nothing smaller to resend. Transcribe it again in full.

## Cost estimates

With **Show cost estimates** on (default):

- **Before the run**, the dialog lists one line per billed step: transcription, the second pass and context agents of two-pass mode, [post-processing](llm-post-processing.md) and auto chapters, each only if it will run, summed into a total. Duration comes from the file headers, or a decode when they lack it. Changing anything that alters the run re-prices it.
- **Pricing basis:** Deepgram, Whisper API, Voxtral and AssemblyAI per audio minute (AssemblyAI extras added). Gemini by audio tokens (about 32 per second). LLM steps by transcript tokens and model, sized by task (a summary answers far shorter than a cleanup).
- **During a multi-part run**, "Cost so far" adds up what finished parts billed.
- **After the run**, a notice and the dialog's **Session spending** block show the run's cost and **Spent this session** (per engine, since Obsidian started), noting runs that could not be priced and steps that are estimates.
- **Measured, not guessed.** Costs use what the provider reported (Deepgram, OpenAI and AssemblyAI billed duration, Gemini token counts by modality, LLM token counts, with reasoning tokens at the output rate, answers cut short or refused still count when they were billed). The estimate is used only when nothing was reported.
- **Check current pricing** links each provider's pricing page. Built-in rates are approximate pay-as-you-go prices for common models. A model without a rate shows "no built-in rate" and is counted separately. whisper.cpp is free.

## LLM post-processing and auto chapters

**LLM post-processing** can clean up, summarize, translate, apply a custom instruction, or build the note from a template, on OpenAI (default, `gpt-6.1-terra`), Anthropic (`claude-opus-5-6`), Google Gemini (`gemini-helium`), Mistral (`mistral-large-latest`) or DeepSeek (`deepseek-flash`). OpenAI, Gemini and Mistral share keys with their transcription engines. It is best-effort: a failure keeps the raw transcript. Full guide: **[LLM post-processing](llm-post-processing.md)**.

### Auto chapters

With **Auto chapters** on (**Transcription > Auto chapters**), an LLM divides a transcribed recording into titled chapters, written to the sidecar and shown in the player's [markers and chapters](audio-player.md#markers-and-chapters) like hand-made ones.

- **On demand:** **Generate chapters from transcript** (context menu, embed menu, palette) opens a dialog with the guidance profile, engine and model for this run and a cost estimate. It starts from the [Default preset](transcription-presets.md), and only what you change there becomes the next default. It reads the recording's recorded outputs (JSON, SRT, VTT, TXT, then notes scoped by timecode links, cleaned-up notes still parse), falling back to files next to the audio and referencing notes. Without a transcript it asks you to transcribe first.
- **After each transcription:** **Generate chapters after transcription** (also per run in the Transcribe dialog) generates them in the background once the transcript is written.
- **Chapter guidance profile** steers the split (by agenda item, topic, question). The shipped **Default** is editable. **None** uses the base prompt. Guidance is appended to a fixed prompt, so it cannot break the response format. It can be [read from a note](transcription-dictionary.md#profiles-read-from-a-note).
- **Validated before writing:** times must fall within the transcript (the model is told the recording's length), chapters closer than about twenty seconds (less on short clips) and malformed entries are dropped, and an unusable answer changes nothing. Re-running replaces only generated chapters. Manual ones are never touched, and a generated chapter on top of a manual one is skipped.
- **Engine:** the **Chapters engine** row lets chapters run on a different service than post-processing. The dialog can switch engine and model for a run. Generating saves that choice, cancelling leaves it. Where one catalogue serves transcription too (Gemini), the dialog warns that picking a model there also changes transcription.
- The dialog offers **Cancel** (Escape and close also cancel). A cancelled run writes nothing.
- The **Auto chapters** block and **Engines** stay visible with transcription off, so old transcripts can still be chaptered. Only **Generate chapters after transcription** disappears.

## Security and storage

- **API keys** live in Obsidian's keychain (**Settings > Keychain**) on this device, never in `data.json` or diagnostics. `data.json` holds only the secret's ID, so syncing it copies no keys. A second device needs each key linked once under the same ID. A key from an earlier version leaves `data.json` after the next start finds it in the keychain.
- **Local whisper.cpp** keeps everything offline.

## Settings reference

Under **Settings > Advanced Audio Recorder > Transcription**. Per-engine fields are in [Engines](#engines). Output formatting in [In-note formatting](#in-note-formatting).

| Setting                             | Description                                                                               | Default                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------- |
| **Enable transcription**            | Master toggle                                                                             | Off                        |
| **Transcribe after recording**      | Auto-transcribe each saved recording (first file only)                                    | Off                        |
| **Show cost estimates**             | Cost before a run and the session total (cloud engines)                                   | On                         |
| **Transcription engine**            | Whisper API / Deepgram / Google Gemini / Mistral Voxtral / AssemblyAI / Local whisper.cpp | Deepgram (new installs)    |
| **Language**                        | `auto`, an ISO code, or several separated by commas. Ignored by Voxtral                   | `auto`                     |
| **Speaker diarization**             | Request speaker labels (engines that diarize)                                             | Off                        |
| **Participant profile**             | Roster offered by default (while diarization is on)                                       | None                       |
| **Translate speech to English**     | Write the recording in English (Whisper API only)                                         | Off                        |
| **Word-level timestamps**           | Per-word timing in JSON (selectable on Whisper API)                                       | Off                        |
| **Request timeout**                 | Minutes per request (cloud). 1-60                                                         | 10                         |
| **Local run timeout**               | Minutes before whisper.cpp is stopped. 1-720                                              | 120                        |
| **Default preset**                  | Preset every run starts from                                                              | Default (general settings) |
| **Advanced settings**               | Reveals the dictionary and two-pass mode                                                  | Off                        |
| **Advanced two-pass transcription** | Two passes, the second biased by LLM context (about 2x cost)                              | Off                        |
| **Second-pass length safeguard**    | Keep the second pass only if at least this fraction of the first                          | 0.8                        |
| **Destination**                     | Insert into note / Save to file / Note and file / Save to file and link it in the note    | Insert into note           |
| **File format**                     | JSON / SubRip / WebVTT / Plain text (when not note-only)                                  | JSON                       |

Related: [Recording](recording.md) · [Multi-track recording](multi-track-recording.md) · [Audio player](audio-player.md#timecode-links) · [Settings reference](settings-reference.md) · keys for [OpenAI](use-cases/openai-whisper-api-key.md), [Groq](use-cases/groq-whisper-setup.md), [Deepgram](use-cases/deepgram-api-key.md), [Gemini](use-cases/gemini-api-key.md), [Anthropic](use-cases/anthropic-api-key.md), [whisper.cpp](use-cases/local-whisper-cpp.md) · [Transcribe after recording](use-cases/transcribe-after-recording.md) · [Meeting notes workflow](use-cases/meeting-notes-workflow.md).

## Troubleshooting

- **"Transcribe audio" is missing from the menu**: turn on **Enable transcription**.
- **The palette command does nothing**: the active file must be audio (open the file or its note).
- **No speaker labels**: use a diarizing engine (Whisper API only with **Endpoint returns speaker labels**), and turn on **Speaker diarization** and **Include speakers**.
- **Speaker names change partway through a Gemini or Voxtral transcript**: the recording was sent in parts (over 10 minutes on Gemini, over an hour on a Voxtral Transcribe 3 or 3.1 model) and nobody spoke in the 30 seconds two parts share, so nothing matched. Use **Rename speakers** to merge them, or Deepgram, which sends the file whole.
- **"Could not insert the transcript into the note"**: the note was deleted or moved during the run. The transcript was saved as a file (path in the notice).
- **A request times out**: raise **Request timeout** (up to 60) or split the file.
- **whisper.cpp is stopped early**: raise **Local run timeout** (up to 720) or use a smaller model.
- **A part of a long recording is missing**: see the callout and notice, then run [Transcribe the parts that failed](#transcribing-the-parts-that-failed) or check quota and key.
- **Large file on Whisper**: files over 25 MB are chunked automatically. If a chunk still fails, lower **Upload chunk size**.
- **401/403/quota errors**: check the key, base URL and billing. A key is required only while **Base URL** points at the vendor's own host, so a `401` from your own endpoint means it wants a key after all ([Engines reference](settings-reference.md#engines)).
- **"Retrying"**: the provider refused for now (rate limit or fault). Each part is tried up to three times, honouring the wait the provider names (`Retry-After-Ms` or `Retry-After`, or the error itself on Gemini) or backing off from two seconds. Spent credit, a spend limit, a daily quota, a request larger than the limit or a gateway timeout (504, 524) is not retried. A wait over a minute reports the part missing instead. **Cancel** ends a pause. Each refusal is logged in the developer console (**Ctrl+Shift+I** / **Cmd+Option+I**). Retries resend the same prepared audio. A recording is decoded at most once per run.

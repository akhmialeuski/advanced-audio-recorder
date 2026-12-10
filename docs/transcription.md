# Transcription (speech-to-text)

**Advanced Audio Recorder** can turn any recording - or any existing audio file in your vault - into searchable text. Transcription is **off by default**: enable it under **Settings > Advanced Audio Recorder > Transcription**, choose an engine, supply its credentials, and then run it on a file from the context menu, a command, or automatically right after recording. The transcript can be inserted into a note, saved as a sidecar file, or both, with fully configurable in-note formatting and optional [LLM post-processing](llm-post-processing.md) on top.

- [Enabling transcription](#enabling-transcription)
- [Three ways to run it](#three-ways-to-run-it)
- [Engines](#engines)
    - [Whisper API (OpenAI-compatible)](#whisper-api-openai-compatible)
    - [Deepgram](#deepgram)
    - [Google Gemini](#google-gemini)
    - [Mistral Voxtral](#mistral-voxtral)
    - [AssemblyAI](#assemblyai)
    - [Local whisper.cpp (desktop)](#local-whispercpp-desktop)
- [Model picker and language](#model-picker-and-language)
    - [Several languages in one recording](#several-languages-in-one-recording)
- [Speakers and diarization](#speakers-and-diarization)
    - [Naming speakers](#naming-speakers)
    - [Splitting a line between speakers](#splitting-a-line-between-speakers)
    - [Merging lines into one](#merging-lines-into-one)
- [Biasing recognition toward your own terms](#biasing-recognition-toward-your-own-terms)
- [Advanced two-pass transcription](#advanced-two-pass-transcription)
- [Output: where the transcript goes](#output-where-the-transcript-goes)
- [In-note formatting](#in-note-formatting)
- [The Transcribe dialog (per-run overrides)](#the-transcribe-dialog-per-run-overrides)
    - [Transcription presets](#transcription-presets)
- [Progress and minimizing](#progress-and-minimizing)
- [Transcribing a folder](#transcribing-a-folder)
- [Transcribing the parts that failed](#transcribing-the-parts-that-failed)
- [Cost estimates](#cost-estimates)
- [LLM post-processing](#llm-post-processing)
- [Auto chapters](#auto-chapters)
- [Security and storage](#security-and-storage)
- [Settings reference](#settings-reference)
- [Troubleshooting](#troubleshooting)

---

## Enabling transcription

Open **Settings > Advanced Audio Recorder > Transcription** and turn on **Enable transcription**. The rest of the section appears only while it is on. From top to bottom you then configure:

1. **Transcription engine** - the row naming the service that transcribes, with the **Engines** entry under it opening the page where that service is configured: base URL, API key, and model.
2. **Transcribe after recording** - auto-transcribe each saved recording (off by default).
3. **Show cost estimates** - the estimated API cost before a run and the running session total (on by default).
4. **Language** - `auto` to detect, an ISO code, or several codes separated by commas for a recording that switches language.
5. **Speaker diarization** - request speaker labels (only some engines).
6. **Translate speech to English** - write the recording down in English whatever was spoken, using the engine's own translating operation (only some engines).
7. **Participant profile** - shown while diarization is on, with the **Participant profiles** catalogue under it.
8. **Word-level timestamps** - per-word timing in JSON output, selectable on Whisper API and decided by the engine on the other five.
9. **Request timeout** - the per-request network deadline (cloud engines only), replaced by **Local run timeout** on local whisper.cpp.
10. **Presets** - the **Default preset** the Transcribe dialog opens with and the **Transcription presets** catalogue, in a block of their own (see [Transcription presets](#transcription-presets)).
11. **Transcript output** - destination, file format, and in-note formatting.
12. **Auto chapters** - optional LLM-generated chapters for the enhanced player (see [Auto chapters](#auto-chapters)).
13. **LLM post-processing** - optional, documented separately in [LLM post-processing](llm-post-processing.md).
14. **Advanced** - the dictionary profiles and the experimental two-pass mode, behind the **Advanced settings** master switch.

---

## Three ways to run it

Once transcription is enabled, you can start a run in three ways:

| Method                         | How to trigger it                                                                                   | When it is available                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Transcribe audio** (menu)    | Right-click an audio file in the **File Explorer**, an audio **embed link**, or an embedded player. | Always, for any audio file, once transcription is enabled.           |
| **Transcribe audio** (command) | Run the identically named command from the palette (`Ctrl/Cmd + P`); it targets the active file.    | Only when transcription is enabled **and** the active file is audio. |
| **Transcribe after recording** | Toggle **Transcribe after recording** on; every new recording is transcribed when it is saved.      | Automatic; runs as soon as a recording finishes saving.              |

The first two open the **Transcribe audio** dialog, where you can override the engine, language, diarization, destination, and file format for that single run (see [The Transcribe dialog](#the-transcribe-dialog-per-run-overrides)). The automatic path opens the same dialog with progress already running, so an auto-run stays visible and you can still cancel it.

> **Auto-transcribe and multiple files.** **Transcribe after recording** transcribes **only the first saved file** by design. A multi-track session in **Multiple files** mode, or an [auto-split](recording.md#automatic-splitting) recording, produces several files; auto-transcribing all of them could fire many paid API calls at once. To transcribe the other parts, run **Transcribe audio** on each from its context menu. See [Recording](recording.md) and [Multi-track recording](multi-track-recording.md).

---

## Engines

Choose the **Transcription engine** from the dropdown. Six engines are available:

| Engine                              | Type                        | Size limit per request | Diarization | Network  |
| ----------------------------------- | --------------------------- | ---------------------- | ----------- | -------- |
| **Whisper API (OpenAI-compatible)** | Cloud (OpenAI, Groq, …)     | 25 MB (hard)           | Opt-in¹     | Required |
| **Deepgram**                        | Cloud (pre-recorded API)    | 2 GB                   | Yes         | Required |
| **Google Gemini**                   | Cloud (multimodal)          | 2 GB                   | Yes         | Required |
| **Mistral Voxtral**                 | Cloud (batch transcription) | 1 GB                   | Yes         | Required |
| **AssemblyAI**                      | Cloud (pre-recorded jobs)   | 2.2 GB                 | Yes         | Required |
| **Local whisper.cpp (desktop)**     | Local binary, fully offline | None (local)           | No          | None     |

¹ Only when the server behind the base URL diarizes and you say so on the engine's page; see [Whisper API](#whisper-api-openai-compatible).

Audio preparation (decoding and chunking, when a provider needs it) happens **in memory**. Whenever a provider accepts the original container and the file fits the limit, the file is sent untouched, which keeps memory low and avoids re-encoding. Nothing is written to disk during preparation, except that the local whisper.cpp engine hands each request to the binary as a temporary WAV and deletes it afterward.

### Whisper API (OpenAI-compatible)

OpenAI's speech-to-text API, and any OpenAI-compatible host (for example **Groq**), addressed by base URL, key, and model. This is the **default** engine.

Settings to fill:

| Setting                             | Description                                                                                                                     | Default                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Upload chunk size**               | Megabytes per WAV chunk when a recording is too large to upload whole. Range 1-24 MB.                                           | 24                          |
| **Base URL**                        | OpenAI-compatible endpoint base, e.g. `https://api.openai.com/v1` or a Groq URL. Shared with the OpenAI engine.                 | `https://api.openai.com/v1` |
| **OpenAI API key**                  | Your API key, read by this engine and by the OpenAI one. Kept in Obsidian's keychain on this device.                            | ---                         |
| **Endpoint returns speaker labels** | Turn on only if the server at the base URL diarizes. Speaker diarization is then offered for this engine.                       | Off                         |
| **Model**                           | Model id in use, picked from the ids the **Model catalogue** entry below it holds. Must support `verbose_json` with timestamps. | `whisper-1`                 |

Behavior and limits:

- **Per-request limit is a hard 25 MB.** Files **at or under 25 MB** are uploaded in their **original container**, untouched.
- **Larger files** are resampled to **16 kHz mono**, split into upload-sized WAV chunks (sized by **Upload chunk size**, default 24 MB to stay under the 25 MB limit), and the per-chunk results are stitched back onto one timeline.
- **Diarization only from a server that offers it.** OpenAI's own `whisper-1` returns no speaker labels, but a self-hosted OpenAI-compatible server may, and the plugin cannot tell the two apart. So **Speaker diarization** stays disabled for this engine until you turn on **Endpoint returns speaker labels** on its page, which says your server diarizes. A diarized run then adds `diarize=true` to the request, the field the OpenAI-compatible hosts that diarize read, and keeps asking for `verbose_json`, so timing, word timestamps and the dictionary prompt work as before. Each segment's `speaker` (or `speaker_id`) becomes its speaker label. A host that answers speakers in a separate `speaker_segments` list is read from that list. The labels are kept as the server writes them, for example `SPEAKER_00`, and can be renamed like any other engine's.
    - **If the server ignores the field**, the transcript comes back without speakers and a notice says the endpoint returned no speaker labels, so a wrong setting does not go unnoticed. Turn the setting off if your server cannot diarize. A server that refuses unknown fields fails the run with its own error instead.
    - **Long recordings.** A recording over the 25 MB limit is split into chunks, and the server numbers speakers per request, so labels can differ between chunks. The run warns about this, as it does on every engine that splits.
    - **Not with speech translation.** The translating operation takes no diarization field, so a translated run carries no speakers.
    - OpenAI's own diarizing model, `gpt-4o-transcribe-diarize`, is not supported. It answers in a different format (`diarized_json`), takes no prompt and no timestamp granularity, and is scheduled to shut down on February 26, 2027.
- **Speech translation.** The endpoint carries a second operation that writes the recording down in **English** whatever was spoken. Turn on **Translate speech to English** to use it.

    Chunking and the dictionary bias behave exactly as they do on the transcription operation, but the translation one takes a narrower set of fields, so two things are dropped from the request rather than sent and refused. The **Language** hint goes, because it would describe the audio rather than the answer. **Word-level timestamps** go with it, because the operation has no timing granularity to ask for and answers with segments only, so a translated transcript carries per-segment timings and never per-word ones.

    This is the only engine that offers speech translation at all. To translate into any other language, or on any other engine, use the [translation task](llm-post-processing.md) of LLM post-processing instead, which runs on the finished transcript.

- **Model requirements.** Only models that return `verbose_json` with segment timestamps work. `whisper-1` is OpenAI's; `whisper-large-v3` and `whisper-large-v3-turbo` are served by Groq and other compatible hosts. OpenAI's `gpt-4o-transcribe` models do **not** support `verbose_json`, and `gpt-transcribe` documents no segment timestamps, so both are intentionally excluded. OpenAI has scheduled `whisper-1` to shut down on February 26, 2027.

Getting a key: [OpenAI Whisper API key](use-cases/openai-whisper-api-key.md) · [Groq Whisper setup](use-cases/groq-whisper-setup.md). The **Whisper API models** link in the **Model** row's description points at the [OpenAI speech-to-text guide](https://developers.openai.com/api/docs/guides/speech-to-text).

![The Whisper API engine page under Engines, with the Base URL, the OpenAI API key keychain picker, the Endpoint returns speaker labels toggle turned off, Model and Upload chunk size rows](images/settings-engine-whisper-api.png)

### Deepgram

Deepgram's official **pre-recorded** transcription API, with strong diarization.

Settings to fill:

| Setting              | Description                                                                                                          | Default                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| **Base URL**         | Deepgram API base.                                                                                                   | `https://api.deepgram.com/v1` |
| **Deepgram API key** | Your Deepgram key. Kept in Obsidian's keychain on this device.                                                       | ---                           |
| **Model**            | Model id in use, picked from the ids the **Model catalogue** entry below it holds (e.g. `nova-3`, `nova-2-meeting`). | `nova-3`                      |

Behavior and limits:

- **Up to 2 GB sent whole.** Because the entire recording goes in one request, **diarization keeps consistent speaker numbering across the whole file**.
- **Diarization supported.** Turn on **Speaker diarization** to request speaker labels.
- **Billing.** A free Deepgram account includes a generous starter credit; beyond that, usage is pay-as-you-go.
- The catalogue is seeded with the Nova, Enhanced, and Base families together with the Whisper models Deepgram hosts, and you can add your own ids to it.
- **Custom dictionary support depends on the model.** Nova-3 biases with keyterm prompting and Nova-2 and older with keyword boosting, while the hosted Whisper models cannot bias; see [Biasing recognition toward your own terms](#biasing-recognition-toward-your-own-terms).

Getting a key: [Deepgram API key](use-cases/deepgram-api-key.md). The **Deepgram model list** link in the **Model** row's description points at the [Deepgram model list](https://developers.deepgram.com/docs/model).

![The Deepgram engine page under Engines, with the Base URL, Deepgram API key keychain picker and Model rows](images/settings-engine-deepgram.png)

### Google Gemini

Google's multimodal `generateContent` API. Audio up to 14 MB travels inline in that one request, and larger audio is uploaded through the File API first.

Settings to fill:

| Setting                   | Description                                                                                                                       | Default                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **Base URL**              | Gemini API base (no version segment).                                                                                             | `https://generativelanguage.googleapis.com` |
| **Google Gemini API key** | Your Gemini key. Kept in Obsidian's keychain on this device.                                                                      | ---                                         |
| **Model**                 | Model id in use, picked from the ids the **Model catalogue** entry below it holds (e.g. `gemini-4-hydrogen`, `gemini-3.8-flash`). | `gemini-4-hydrogen`                         |

Behavior and limits:

- **Short audio in one request.** Audio up to 14 MB, which covers a quick note and about seven minutes of decoded WAV, is sent inline in the `generateContent` request, with no upload, no wait for the file to be processed and no cleanup afterwards. When Google Gemini is also the quick note rewrite engine, that one request carries the quick note profile's instruction and returns the rewritten text, as [Quick notes](quick-notes.md#choosing-the-engines) describes.
- **A longer recording is uploaded once.** A recording of up to 2 GB goes to the File API a single time, and every request for it points at that upload. The upload is deleted when the run ends, however it ended.
- **Recordings go as they are.** WebM, MP4, M4A, WAV, MP3, AAC, OGG, FLAC and AIFF are sent in the container they were recorded in, with nothing decoded on your device, and that covers the `webm` this plugin records by default. Any other container is decoded to **16 kHz mono WAV** before upload. A long recording whose length the plugin cannot read is decoded too, because its parts are planned by that length.
- **A recording longer than 10 minutes is asked for in parts.** The parts are of equal length, and Gemini cuts each one out of the uploaded file itself, so the plugin sends a start and an end and is billed for that stretch alone. Up to four parts are transcribed at the same time, which is why an hour-long recording takes about as long as two of its parts. A recording of exactly 10 minutes still goes in one request.
- **Speakers are matched across parts.** Every part after the first is sent with the last 30 seconds of the part before it. Gemini numbers speakers per request and names them only where it hears a name, so the plugin compares who speaks in that shared stretch and gives each later part the names of the earlier one. The shared stretch is written once. When nobody speaks in it, the later part keeps its own labels, and **Rename speakers** settles them.
- **A part whose timecodes drifted is put back on time.** Gemini keeps time well near the start of the audio it is given and can lose it further on: on a 24-minute lesson the middle part of two runs ended 8 to 10 seconds late. The lines both neighbouring parts transcribed in their shared 30 seconds show by how much, because the later part has just started there. When at least two such lines agree on 3 seconds or more, the earlier part's lines are moved back by that much at the seam and by nothing at its start, in proportion to the time in between. On those two runs this halved the drifted part's error and placed a phrase spoken at 14:29 at 14:28. The last part has no later neighbour to check it against.
- **A runaway answer is cut short.** Each request may answer with a number of tokens that follows from the length of its audio, so a model that starts repeating one word stops early and the part is split in two and asked for again.
- **A part whose timecodes do not fit it is sent again.** Gemini writes the start and end of every segment itself rather than measuring them on the audio, and on a long part they can drift from one request to the next. An answer with a line that starts more than 5 seconds past the end of the part, or whose lines stop more than a minute before its end on any part but the recording's last, is set aside and the part is sent once more, which is billed like any other request.

    A line that only ends past the part is the sentence the part's end cut off, so it is kept and ends where the part ends, and the next part, which heard that sentence whole, takes over from its start.

    When the second answer does not fit either, the lines inside the part are kept, the lines past its end are dropped, and the part is listed in the incomplete-transcription warning with the reason, so [Transcribe the parts that failed](#transcribing-the-parts-that-failed) can ask for it again. When sending the part again fails, the first answer is kept the same way, and the reason names that failure too. An answer that spreads too little speech over the whole part still passes, because its lines stay inside the part and reach its end.

- **Diarization supported.** Turn on **Speaker diarization** to request speaker labels.
- **Several languages in one recording.** The only engine that reads a list of languages. With **Language** set to codes separated by commas, every segment comes back in the language it was spoken in and is tagged with its code. See [Several languages in one recording](#several-languages-in-one-recording).

Getting a key: [Gemini API key](use-cases/gemini-api-key.md). The **Gemini model list** link in the **Model** row's description points at the [Gemini model list](https://ai.google.dev/gemini-api/docs/models).

![The Google Gemini engine page under Engines, with the Base URL, Google Gemini API key keychain picker, Model and Max output tokens rows](images/settings-llm-gemini-provider.png)

### Mistral Voxtral

Mistral's batch transcription endpoint, running the Voxtral Mini Transcribe models. One Mistral account serves both this engine and the [Mistral chat models](llm-post-processing.md) used for post-processing, so the endpoint and the key are entered once.

Settings to fill:

| Setting             | Description                                                                                                     | Default                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Base URL**        | Mistral API base, shared with the Mistral chat engine.                                                          | `https://api.mistral.ai/v1` |
| **Mistral API key** | Your Mistral key. Kept in Obsidian's keychain on this device.                                                   | ---                         |
| **Model**           | Model id in use, picked from the ids the **Model catalogue** entry below it holds (e.g. `voxtral-mini-latest`). | `voxtral-mini-latest`       |

Behavior and limits:

- **Up to three hours in one request**, so a whole meeting is transcribed in one piece and speaker numbering stays consistent from start to finish. Files are sent whole up to **1 GB**. A recording the plugin decodes, which includes the `webm` it records by default, has its length measured before anything is uploaded, and one past the three-hour mark is split into parts of up to three hours that are stitched back onto one timeline. Speaker numbering can then reset between parts, and a diarized split shows the same warning as on Gemini. An already-accepted container longer than three hours is measured only by the endpoint, which refuses it in Mistral's own words.
- **Container conversion.** MP3, WAV, M4A, FLAC, and OGG are uploaded untouched. Any other container, including the `webm` this plugin records by default, is decoded to **16 kHz mono WAV** first, which costs time and memory on a long recording. Choosing MP3 or M4A as the [recording format](recording.md) avoids the decode entirely.
- **Diarization supported.** Turn on **Speaker diarization** to request speaker labels, and whatever the endpoint names them they can be renamed like any other engine's.
- **The engine detects the language itself.** Mistral refuses a language hint alongside the timestamp granularity that makes the response carry timed segments at all, so the granularity is sent and the hint is not. **Language** stays editable while this engine is selected, because auto chapters fall back to that same field when a transcript carries no detected language, and the note under the row says the transcription request ignores it.
- **Segment-level timing only.** Mistral lists word-level timestamps among this model's features and the endpoint does accept `word`, but it has no way to return words and sentences together. Asking for both levels is refused outright, and asking for words alone returns the same list of segments with one word in each, which would leave the transcript a column of single words with no sentences, no usable timecode links and nothing for chapters to work from. **Word-level timestamps** is therefore shown disabled here and the JSON file output holds segment times.
- **Biasing through a term list.** The dictionary is sent as `context_bias`, at most **100 terms** per request. A multi-word entry is joined with underscores the way Mistral's own examples write them, so `affordable health care` is sent as `affordable_health_care`. Terms past the hundredth are reported in a notice rather than dropped silently.
- **A generous request deadline.** The whole recording travels in one request, and the endpoint needs far longer to transcribe three hours of it than the upload itself takes, so the deadline never falls below 20 minutes. **Request timeout** still caps it, so raise that setting above its 10-minute default before transcribing a recording of more than about an hour.
- **No speech translation.** The endpoint has no translating operation, so **Translate speech to English** is disabled for this engine. Use the [translation task](llm-post-processing.md) of LLM post-processing on the finished transcript instead.

Getting a key: [Mistral API key](use-cases/mistral-api-key.md). The **Voxtral model list** link in the **Model** row's description points at the [Mistral offline transcription guide](https://docs.mistral.ai/studio/audio/speech_to_text/offline_transcription).

### AssemblyAI

AssemblyAI's pre-recorded transcription. Unlike the engines that answer one request, it works as a job: the recording is uploaded, a transcript is queued for it, and the plugin reads the job's status every three seconds until it completes.

Settings to fill:

| Setting                | Description                                                                                                                   | Default                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| **Base URL**           | AssemblyAI API base. Use `https://api.eu.assemblyai.com` for the EU region.                                                   | `https://api.assemblyai.com` |
| **AssemblyAI API key** | Your AssemblyAI key. Kept in Obsidian's keychain on this device.                                                              | ---                          |
| **Model**              | Model id in use, picked from the ids the **Model catalogue** entry below it holds (e.g. `assemblyai-stt-3-7`, `universal-2`). | `assemblyai-stt-3-7`         |

Behavior and limits:

- **Up to ten hours in one job**, so a whole meeting is transcribed in one piece and speaker numbering stays consistent from start to finish. Files are sent whole up to **2.2 GB**, in the container they were recorded in, the default `webm` included, so nothing is decoded first.
- **Diarization supported.** Turn on **Speaker diarization** to request speaker labels. AssemblyAI names speakers with letters, and the transcript shows them as `Speaker 1`, `Speaker 2`, which can be renamed like any other engine's.
- **Segments are sentences.** Each sentence of the answer becomes one transcript line with its own timecode, so a long monologue is not folded into a single line.
- **Per-word timing on every run.** Every sentence comes back with its words, so **Word-level timestamps** is shown disabled in the on position and the JSON file output always carries them.
- **One language per recording.** The first code in **Language** is sent, with a regional code such as `en-US` written the way the endpoint takes it. With no code the engine detects the language itself. The flagship model covers 32 languages, and for a code outside them AssemblyAI falls back to Universal-2 on its own. Detection on the flagship alone does not fall back, so name the language, or pick `universal-2`, for a recording in a language the flagship does not cover.
- **Biasing through keyterms.** The dictionary is sent as `keyterms_prompt`. A phrase may hold at most **6 words**, and the words of all phrases together at most **1000** on the flagship model and **200** on `universal-2`. Terms that do not fit are reported in a notice rather than dropped silently.
- **Extras are billed on top of the model.** The flagship costs about $0.21 per audio hour and `universal-2` about $0.15. Speaker labels add about $0.02 per hour and keyterms about $0.05, and the [cost estimate](#cost-estimates) adds each one the run asks for.
- **The wait is capped by Request timeout.** The job has that whole limit to complete, and the upload is capped by it too, so raise the setting above its 10-minute default before transcribing a recording of several hours. A status read that fails in passing, on a server error or a dropped connection, is repeated on the same job within that limit, so the recording is uploaded and billed once.
- **No speech translation.** **Translate speech to English** is disabled for this engine. Use the [translation task](llm-post-processing.md) of LLM post-processing on the finished transcript instead.

Getting a key: [AssemblyAI API key](use-cases/assemblyai-api-key.md). The **AssemblyAI model list** link in the **Model** row's description points at AssemblyAI's [speech model guide](https://www.assemblyai.com/docs/pre-recorded-audio/select-the-speech-model).

### Local whisper.cpp (desktop)

Runs a local `whisper.cpp` binary with **no network access** - everything stays on your machine. Desktop only.

Settings to fill:

| Setting                     | Description                                    | Default |
| --------------------------- | ---------------------------------------------- | ------- |
| **whisper.cpp binary path** | Absolute path to the `whisper.cpp` executable. | ---     |
| **Model path**              | Absolute path to a GGML model file (`.bin`).   | ---     |
| **Extra arguments**         | Optional extra CLI arguments, space-separated. | ---     |

Behavior and limits:

- **Fully offline.** No API key, no upload, and no per-request timeout (the **Request timeout** setting is hidden for this engine because it runs no HTTP request).
- **No diarization.** whisper.cpp does not return speaker labels, so **Speaker diarization** is disabled.
- **Model files.** Download a GGML model and point **Model path** at it. The model description lists the available names: `tiny`, `tiny.en`, `base`, `base.en`, `small`, `small.en`, `medium`, `medium.en`, `large-v3`, `large-v3-turbo`. Names ending in `.en` are **English-only**; the rest are multilingual.
- Each request is handed to the binary as a temporary WAV that is deleted afterward.

Setup walkthrough: [Local whisper.cpp](use-cases/local-whisper-cpp.md). The download link in the model-path description points at the [whisper.cpp models on Hugging Face](https://huggingface.co/ggerganov/whisper.cpp).

![Local whisper.cpp engine settings: binary path, model path, and extra arguments fields](images/local-whisper-settings-engine.png)

---

## Model picker and language

Every cloud engine's page carries the same pair of rows: a **Model** dropdown holding the id in use, and a **Model catalogue** entry below it whose value reads how many ids are saved, for example `7 saved`. Between them you can:

- **Pick from the list** - choose a model id from the **Model** dropdown, which offers the saved ids and nothing else.
- **Add a model** - the add button on the **Model catalogue** page asks for the id your endpoint serves and adds it.
- **Delete one** - the button on a catalogue row removes that id.
- **Put one to work** - tapping a catalogue row selects that id, and the row in use says **In use** under its name.
- **Filter the list** - type in the **Filter models** field above the catalogue once the list is long enough to scroll.
- **Catalogue link** - the **Model** row's description ends in a link to that engine's official model list. Every engine carries one, Voxtral, Anthropic and Mistral included.

The catalogue lives on a page of its own, because a vendor catalogue can run to thirty ids and inline they would bury the settings after them.

The list is seeded on first run with common models for each engine and is fully user-editable. Local whisper.cpp does not use this picker - it takes a model **file path** instead (see above).

The **Language** setting controls the spoken language sent to the engine:

- Leave it as **`auto`** to let the engine detect the language.
- Or set an **ISO code** such as `en`, `ru`, or `es` to force a language. All languages supported by the chosen model work.
- Or list **several codes separated by commas**, such as `pl, uk`, for a recording that switches between them. What the engine does with the list is described below.

### Several languages in one recording

A language lesson, an interview with an interpreter, or a meeting where people switch between two languages is transcribed badly when the engine settles on one language: the passages in the other language come back respelled in the first one's alphabet, and their meaning is lost. Listing every language the recording holds in **Language**, separated by commas, tells the engine to expect the switch.

```text
pl, uk
```

![The Language row with Google Gemini as the transcription engine and pl, uk typed in the field, its note saying that a list of languages makes each segment come back in its own language](images/settings-transcription-language-list.png)

With that value, a Polish lesson whose tutor explains the grammar in Ukrainian comes back with each line in its own language and script:

```text
0:33 - Speaker 2: Możemy od razu po polsku, czy chciałby pan na początku
0:35 - Speaker 2: по-українськи щось мені повідомити?
14:27 - Speaker 2: Jest? Dobrze. Andrzej to mój przyjaciel.
```

Only one engine can be told several languages at once, because only its request is ours to write. The rest receive the first code of the list:

| Engine            | Several codes in **Language**                                                                                                             |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Google Gemini     | Every code is sent. Each segment is written in its own language and script, tagged with its code, and a language may change mid-sentence. |
| Whisper API       | Only the first code is sent, so the whole recording is transcribed as that language.                                                      |
| Deepgram          | Only the first code is sent. Deepgram's own `multi` mode does not cover every language pair, so the plugin does not use it.               |
| Local whisper.cpp | Only the first code is sent.                                                                                                              |
| Mistral Voxtral   | Nothing is sent. The engine detects the language itself.                                                                                  |
| AssemblyAI        | Only the first code is sent. With no code, the engine detects the language itself.                                                        |

What the list changes on Gemini:

- **Every segment carries its language.** The JSON output stores the code on each segment as `language`. Markdown, SubRip and WebVTT outputs show the text only.
- **The recording's own language is the one most of the text is in.** It is what the recording panel shows, what auto chapters write in, and what post-processing is told. A Polish lesson with a Ukrainian opening reads as `pl`.
- **A language outside the list is tagged `other`.** The language field of the response schema takes the codes listed and `other`, so a third language spoken in passing is written in its own script and tagged `other` rather than with a code it is not in. It never becomes the recording's own language, and listing every language you expect gives those segments their real code.
- **Advanced two-pass transcription keeps working.** The second pass is told the same languages, and it is not discarded when the language most of the text is in differs between the passes. It is discarded when any of its parts comes back in a language outside the list that the first pass did not hear in that part.

The plugin names no language of its own in the instruction it sends: the codes come from the field and nowhere else, so any pair or triple works the same way, for example `pl, uk, be` or `de, en`.

A recording of this kind usually needs Google Gemini and its own cleanup profile as well as the list, and a [transcription preset](#transcription-presets) sets all three in one pick.

---

## Speakers and diarization

The transcript data model carries a **speaker** label per segment. To populate it, enable **Speaker diarization** - the provider then detects the number of speakers automatically and labels segments (for example `Speaker 1`, `Speaker 2`).

- **Diarization is available with Deepgram, Google Gemini, Mistral Voxtral, and AssemblyAI**, and with the Whisper API once **Endpoint returns speaker labels** is on for a server that diarizes. For local whisper.cpp, and for a Whisper API endpoint nobody declared, the **Speaker diarization** toggle is **disabled and greyed out**, and its description says why.
- The effective state is what matters: a stored "on" reads as off the moment you switch to an engine that cannot diarize, so the toggle never claims a result it cannot deliver.

When diarization is **not in effect** (an engine that cannot diarize, or the toggle turned off), speaker labels are **stripped from the transcript entirely**. Neither the in-note Markdown nor the sidecar file - **including JSON** - shows them. The strip happens once on the canonical transcript, so every output path stays consistent.

Because there are no labels to act on without diarization, these output controls are **disabled and dimmed** whenever diarization is not in effect:

- **Include speakers**
- **Merge speaker turns**
- **Speaker format**

![The Transcription block with Deepgram selected and Speaker diarization turned on, above the Translate speech to English, Participant profile, Participant profiles and Word-level timestamps rows](images/settings-transcription-diarization.png)

### Naming speakers

Generic `Speaker 1` / `Speaker 2` labels are rarely what you want in a meeting note. **Rename speakers** is a manual action that replaces those labels with real participant names. Turn it on with the **Rename speakers** toggle under **Settings > Advanced Audio Recorder > Transcription**; the action then appears in the context menu of any recording, in the editor menu of its embed, and in the command palette.

The names you assign are **remembered in the recording's sidecar file** (`<recording>.markers.json`, shared with the player markers - see [Markers and chapters](audio-player.md#markers-and-chapters)). Every transcription - diarized or not - records the outputs it wrote there (with the exact paths, the render templates and heading in effect, and the run's provenance: detected language, engine model, and timestamp), and a diarized run records its speaker roster on top: each speaker's label, the name assigned to it, **where that speaker first talks**, and the **participant names** the run carried. That record is what makes the feature durable:

- **Re-transcribing the same recording re-applies your names automatically.** Once `Speaker 1` is named `Alex`, every output of the next diarized transcription - the in-note Markdown and the transcript files - says `Alex` again without any action from you.

    Names are matched by the engine's label, and a heads-up: **engines number speakers per run**, so when the detected speaker set changes between runs (someone joined, or the engine split differently) a notice asks you to check the assigned names. New labels appear unnamed; names of matched labels are kept.

    A stored name that happens to equal another speaker's label in the new run is **not** applied (nothing could then tell the two apart) - a notice asks you to re-check the names instead. For the same reason the dialog refuses to give one speaker another speaker's label as a name.

    A merge you made on purpose is different: two labels stored under one name are both renamed to it again, so a person the engine keeps splitting stays one speaker run after run.

- **The dialog shows the stored roster as three columns**: the engine label, a name field prefilled with your stored name, and a **play button that plays where that speaker first speaks**. Clearing a name field reverts that speaker to its original label. A recording without a stored roster - never diarized, or transcribed before speaker names were stored - has nothing to rename yet: transcribe it with speaker diarization (once, for older recordings) and the roster appears.
- **Two speakers can be given the same name, which merges them.** Diarization is not perfect: one person is often split across two labels, and one label sometimes drifts between two people. Typing the same name into several rows - `Speaker 3` and `Speaker 5` both `Alex` - makes them one speaker in every output, which is the only way to repair a transcript the engine split wrongly.

    Because it is the one step that cannot be walked back, the dialog asks first, naming the labels it is about to merge; confirming applies it, and the merge is then stored, so re-applying it or re-transcribing the recording never asks again.

    What cannot be undone is the text itself: once both speakers render as `Alex`, nothing in a note or a transcript file says which of them a line belonged to. Giving them separate names again therefore renames nothing that was already merged - the outcome notice says which name was left as it is - and only a **new transcription** brings separate labels back.

    Naming one speaker after **another speaker's engine label** (`Speaker 3` as a name for `Speaker 5`) stays refused, because it says nothing about which of the two you meant: to make them one speaker, give both rows the same real name.

- **Listen to a speaker instead of remembering them.** The dialog sits on top of the note, so the transcript that would tell you who `Speaker 2` is has just been covered up. Press a row's ▶ button and that speaker's opening turn plays; the button turns into ■ while it does, and back to ▶ when you press it again, when the excerpt ends, or when you start another speaker's - only one plays at a time. The column carries nothing else: no seeking, no volume, no markers.

    The excerpt is the speaker's **first uninterrupted turn**, stretched to at least 4 seconds when that turn is a one-word "Yeah" and cut off after 15 seconds when it is an opening monologue. The row also states the timecode ("First speaks at 3:41") so you can find the moment in the transcript afterwards.

    Playback is independent of any player embedded in the note behind the dialog - it neither hijacks it nor shows up in the status-bar transport - and it stops when the dialog closes. Rosters written before this existed carry no timings, so their buttons are disabled with a tooltip saying to transcribe again with diarization.

- **Renames are applied to the outputs each transcription actually wrote**, using the render templates that were in effect at write time (including per-run overrides from the Transcribe audio dialog). Changing **Speaker format** or the other templates in settings later does not break renaming transcripts written with the old ones. **Renaming or moving a written note or transcript file inside Obsidian updates the recorded path automatically**, so the rename keeps reaching it; a recorded output deleted since (or moved outside Obsidian) no longer resolves and is skipped - the outcome notice says so, and the next transcription re-records the current outputs.
- **Each apply is self-healing.** Every replacement also targets the original engine label, so an output that missed an earlier rewrite (a failed write, a file restored from backup) is corrected by the next apply instead of staying out of sync forever. Because the names are already stored by the time you notice, that healing apply is one you press with the fields left exactly as they are: **Apply** stays available when nothing in the roster would change, rewrites the outputs, and records nothing, so the undo history keeps only the steps that actually renamed something. The outputs are rewritten first and the roster and history are committed only afterwards, so the sidecar never claims names the outputs were not even attempted with.
- Renaming touches **only this recording's transcript**. In a note, every transcript line carries a timecode link to its own audio, so a second recording's transcript in the same note is left untouched, and only the lines that belong to this recording are rewritten. Two names can be swapped in one apply, and replacements never chain through each other.
- **LLM post-processing does not exempt a note from renaming.** A **Clean up** or **Custom** pass is asked to keep speaker labels and timestamps on their original lines, so the note it produces almost always still carries the rendered transcript, and every recorded note is therefore rewritten like any other. What the run enabled decides nothing; only what the note turns out to contain does.

    A pass that genuinely restructured the body leaves no rendered label to match, and the outcome notice then says how many notes were left as they are; each untouched note is read back before it is described, so one that already reads the names you are applying is reported as already using them rather than accused of having lost them. When such a pass also stripped the timecode links, the note can no longer be tied to this recording, so the notice points you at **Rename in notes without timecodes** - turn that on and press **Apply** again with the same names to rewrite every matching label in it.

    A **Summary** pass prepends its summary above an intact transcript body and renames normally, and the transcript files next to the recording are updated in every one of these cases.

- **Undo:** every applied mapping is recorded in the sidecar (the last ten). When the history has entries, the dialog offers **Undo last rename**, which restores the previous names across all outputs through the same apply path and removes the undone entry - so pressing it again steps one rename further back each time, and the button disappears once the history is exhausted. A **merge** is the one rename it cannot walk back: the roster returns to the names it held before, and the outputs keep the merged name, because both speakers render as the same text by then. The outcome notice names that text, and separate labels come back only with a new transcription.
- **An unreadable sidecar is protected, not overwritten.** If the `.markers.json` file exists but cannot be read (damaged JSON, sync conflict), the dialog says so instead of pretending the recording has no roster, and all writes to that sidecar are paused so the possibly intact data on disk survives. Restore or remove the file and reopen the dialog; the plugin re-reads it on every access.
- **The recording carries its own participant roster**, so name suggestions do not depend on remembering which profile a meeting belonged to. The **Participant profile** picker defaults to **This recording**, whose names live in the same sidecar file as everything else, and the fields suggest from them as you type. Picking a profile instead **widens** the suggestions with its names rather than replacing them - the recording's own names always come first. Where that roster comes from:
    - **Transcription seeds it.** Pick a **Participant profile** in the Transcribe dialog and that profile's names are written into the recording's sidecar alongside the speaker roster, together with the profile's id - so reopening the rename dialog re-selects that profile automatically. A profile deleted since simply falls back to **This recording**.
    - **Every rename grows it.** A name you apply that was in neither the recording's roster nor the picked profile is added to **both**, in the same write that stores the roster. So a name typed once is suggested by this recording forever after, and by the profile for the next recording that picks it. When the picked profile is read from a note, the name is appended to that note on a line of its own that continues the list its last line belongs to (the same bullet, the next number of a numbered list, an empty checkbox after a task, the same callout), so the note keeps its headings and layout. If that note has gone missing, a notice says the name was not added to it.
    - **Nothing is ever removed.** Transcribing again with a different profile adds that profile's names; it never drops the ones already there, so a recording accumulates everyone who has been named in it.
    - You can still create a profile and add names to it right in the dialog.
- When a transcript has no timecode links to identify the recording (for example with timestamp links turned off), the dialog cannot pin its lines to this audio. It warns you, and only after you opt in does it rewrite every matching label in those notes.

![The Merge speakers confirmation, naming the two labels about to share one name and saying that merged lines cannot be told apart again, above its Merge and Cancel buttons](images/dialog-merge-speakers.png)

![The Participant profile row of the Rename speakers dialog, naming the text last read from a roster note that could not be read](images/dialog-rename-speakers-roster.png)

### Splitting a line between speakers

Diarization also errs the other way: when two people talk over each other, or the engine simply guesses wrong, one transcript line holds words from both of them - and the timestamps of such a turn are usually off with it. **Split selection into another speaker** repairs that line in place.

1. In the note, select the words inside one transcript line that belong to someone else. The selection has to stay on that one line, and the line has to start with its timecode link, which is how the plugin knows which recording it belongs to.
2. Right-click the selection and choose **Split selection into another speaker**. It is offered whenever transcription is enabled, and is also a palette command (and so hotkey-assignable) that acts on the selection in the active editor.
3. In the dialog:
    - **Spoken by** - who the selected words belong to: any speaker the transcript already shows, a participant of the recording nobody is named after yet, or **New speaker (Speaker N)**, the first label no speaker uses.
    - **Time span** - where the selection starts and ends, as `1:23` or `1:23.5`. The fields start from the word timings when the recording's JSON transcript has them, and otherwise from the line's span shared out by text length. Below them a bar covers the line from its start to its end, with a handle at each end of the selection: drag a handle and the fields follow, type into a field and its handle moves. Press the play button to hear the span; a playhead runs along the bar while it plays, and letting go of a handle during playback plays the span again from its new start, so a boundary can be placed by ear. The bar is left out only for a note's last line whose recording cannot be measured, since that line's end is unknown.
    - **Rest of the line spoken by** - shown only when the selection sits in the middle of the line, so the line splits into three. The text after the selection keeps the line's own speaker unless you pick another one. Selecting from somewhere in the line to its end splits it in two, and selecting from its start moves the opening words to the other speaker.
4. Press **Split**.

![The Split selection into another speaker dialog for a selection in the middle of Tom's line: the quoted selection, Spoken by set to Maria, the Time span fields 12:48 and 12:56 prefilled from the word timings beside a play button, the bar of the line from 12:41 to 12:59 with its two handles on 12:48 and 12:56, and Rest of the line spoken by set to Tom, above the Split and Cancel buttons](images/dialog-split-transcript-line.png)

What changes:

- **The note.** The line is replaced by one line per part, written with the same templates the transcript was written with (read from the recording's sidecar) and with a timecode link at each part's start. The edit goes through the editor, so **Ctrl/Cmd+Z** undoes it like any other.
- **The transcript files.** When the transcription saved a **JSON** transcript, its segments behind the line are split at the entered times, each part keeping the word timings spoken in it, and every transcript file the run wrote (JSON, SRT, WebVTT, TXT) is rewritten from it. Without a JSON transcript - or when it holds no segments whose text matches the line, for example after hand edits, or two identical lines of one speaker in the same second - only the note changes; the dialog says so beforehand and the notice afterwards counts the files kept as they were. Subtitles and plain text drop the timings a split needs, so they are never cut on their own, and translations are never touched. These writes are not undone by the editor's undo.
- **The speaker roster.** A new speaker, or a participant nobody was named after, is added to the recording's roster under the next free `Speaker N` label with the selection as its first turn, so **Rename speakers** lists it, plays it, and renames its lines like any diarized speaker.

The dialog refuses times that leave the text before the selection no time (the selection has to start after the line does) or the text after it none (it has to end before the line does), and it refuses to write when the line changed while the dialog was open. A sidecar that cannot be read is protected the same way as in **Rename speakers**: nothing is split until it is restored or removed.

### Merging lines into one

The reverse repair: diarization sometimes cuts one person's turn into several lines - it hears a pause as a change of speaker, or hands a few words in the middle to someone else - and the note reads more fragmented than the conversation was. **Merge selected lines into one** joins consecutive transcript lines into a single line of one speaker.

1. In the note, select the lines, from anywhere in the first to anywhere in the last. They have to follow each other: only the blank lines the transcript separates its lines with may lie between them, not a heading, a remark of yours, or a line of another recording. Lines the selection only touches at their very end or start (as when whole lines are selected) are left out.
2. Right-click the selection and choose **Merge selected lines into one**. It is offered whenever transcription is enabled and the selection reaches over more than one line (a selection inside one line offers the split instead), and is also a palette command (and so hotkey-assignable) that acts on the selection in the active editor.
3. In the dialog:
    - **Lines** and **Merged text** - how many lines are merged, the speakers they show, and the text they become.
    - **Spoken by** - who the merged line belongs to. It starts as the speaker of the first line. Any speaker the transcript shows, a participant of the recording nobody is named after yet, or **New speaker (Speaker N)** can be picked, exactly as in the split. A transcript that was never diarized offers **No speaker**.
    - **Time span** - the whole passage, from the start of the first line to the end of the last one. Press the play button to hear all of it, to check that it really is one speaker. Press it again to stop, and again to play it once more. A note's last lines whose recording cannot be measured have no known end, and offer no button.
4. Press **Merge**. Merging two lines is done at once. Merging three or more folds several turns, often of several speakers, into one, so a confirmation first names how many lines become one and whose line it becomes.

![The Merge selected lines into one dialog for three lines shown as Tom, Maria and Tom: the merged text quoted in full, Spoken by set to Tom as the first line's speaker, and the Time span from 12:41 to 12:56 beside a play button, above the Merge and Cancel buttons](images/dialog-merge-transcript-lines.png)

![The Merge 3 lines confirmation, saying that the three transcript lines become one line spoken by Tom at the first line's time, that the other lines' speakers and times are dropped, and that only the note can be undone with the editor, above its Merge and Cancel buttons](images/dialog-merge-transcript-lines-confirm.png)

What changes follows the split:

- **The note** gets one line in place of the selected ones (blank lines between them included), written with the recording's templates and a timecode link at the first line's time, and **Ctrl/Cmd+Z** undoes it.
- **The transcript files** are rewritten from the JSON transcript, whose segments behind the lines become one segment spanning them and keeping all their word timings - but only when the JSON holds each line's segments and they follow each other without a gap. When it holds a turn between two of the lines that the note no longer shows (a line deleted by hand), or there is no JSON transcript, only the note changes. The dialog says so beforehand, and the notice counts the files kept as they were.
- **The roster** gets a new speaker or a participant under the next free `Speaker N` label, with the merged passage as its first turn.

The dialog refuses to write when any of the lines changed while it was open, and over a sidecar that cannot be read.

---

## Biasing recognition toward your own terms

Names, abbreviations, and domain jargon are the words an engine mishears most often. **Dictionary profiles** live under the **Advanced settings** master switch (**Settings > Advanced Audio Recorder > Transcription > Advanced settings**), which is off by default; turn it on to reveal the dictionary and the two-pass mode, and with it off a recording transcribes in one plain pass with no biasing.

The profiles are named glossaries, one term per line, so you can keep separate lists for different meeting types (standup, legal, medical) instead of one merged glossary that dilutes the bias.

Manage them in the settings tab: **Dictionary profiles** opens a page whose entry shows the profile in use. That page is a list of the saved profiles with a filter above them, each entry saying how many terms it holds and whether a run uses it, plus **Add profile** for another one. Opening an entry gives that profile a page of its own with its terms across the full width, a **Dictionary profile** switch that makes it the profile in use, and **Rename profile** and **Delete profile**.

That switch decides which profile a run applies by default, and the Transcribe dialog lists every saved profile whichever one is in use. Names are unique, because a profile's page is addressed by its name.

A term may contain spaces, so a full name or a multi-word product stays intact, while blank lines and case-insensitive duplicates are ignored. In the per-run **Transcribe audio** dialog you choose which profile to apply for that run, or **None**; the last choice is remembered and becomes the default for the next dialog and for transcribe-on-save.

**A profile can be read from a note.** A glossary of a hundred terms is easier to keep as an ordinary note: it is edited in the normal editor, synced and versioned with the vault, linked to the project it belongs to, and editable from a phone without opening the plugin settings.

Below that switch, every profile page has a **Source** row that chooses where the profile's text comes from. **Typed text** keeps the terms field, and **Note** replaces it with a **Note** row that suggests the vault's notes; an **Open note** action joins it once a note is picked. The description under **Source** names the text the profile applies, `Uses the text typed in the settings.` or `Uses the text of Glossaries/Standup.md.`, and while **Note** is chosen with no note picked yet it opens with `No note picked yet.`, because the typed text still applies.

Nothing is stored for that choice until a note is picked, so closing the settings first returns the page to **Typed text**. Picking a note for a profile that holds typed text asks first, because the note's text takes its place: an empty note is offered the typed text, which is added to it, and any other note is confirmed before the typed text is lost.

A note that cannot be read is not picked, and a notice says so. The line is drawn with the page, so a note renamed or deleted while the settings stay open is reflected the next time the page is opened.

Once a note is picked, the profile's text becomes the note's text below its frontmatter. A transcription and a chapter generation read the note again as they start, and the **Rename speakers** dialog reads it as it opens, from the note's editor when it is open, so an edit made a moment before applies, and an edit saved during a run applies to the next one.

The note's Markdown is read the way the vault renders it:

- List markup is read the way a list is meant: a glossary written as bullets, a numbered list, or checkboxes, inside a callout or not, yields the terms without the markers, and a link yields the name it shows (its alias, or else the name of the linked note).
- Bold, italic, highlighted text, and inline code yield the text inside them, a Markdown link yields its label, and struck-through text and embeds yield nothing.
- Headings, horizontal rules, tables, code blocks, `%%` comments, and the title line of a callout are skipped.
- Each line is one term, so a definition written after a term on its line is sent with it.

The same rules hold for terms typed into the settings.

Renaming or moving the note, or the folder holding it, inside Obsidian keeps the profile pointed at it. When the note disappears (deleted, moved outside Obsidian, or not yet delivered by sync), the profile keeps the text last read from it, **Source** says `Uses the text last read from Glossaries/Standup.md, which is missing.`, and a run that applies it names the note in a notice and goes ahead with that text. A note that is in the vault and cannot be read, for example while another program holds it locked, is handled the same way: a run, and the **Rename speakers** dialog under its profile picker, say that the note could not be read and use the text last read from it.

Every catalogue entry names where its text comes from beside what it holds and whether a run uses it, for example `In use, note, 12 terms`, `Typed text, 3 terms`, or `Note missing, 12 terms`. The picker of the profile in use repeats the line from **Source** under its description, and the profile pickers of the **Transcribe audio**, **Generate chapters**, and **Rename speakers** dialogs show the same line for the profile picked there.

Choosing **Typed text** again detaches the profile and leaves the note's current text in its terms field, ready to edit (or the text last read from it, with a notice, when the note cannot be read), while emptying the **Note** field keeps the page on a note until another one is picked. Participant rosters, chapter guidance, and post-processing prompts can be read from notes the same way, and a prompt is sent exactly as the note holds it, Markdown included.

![A dictionary profile page with Source set to Typed text and the terms typed into the settings](images/settings-dictionary-profiles.png)

![The same page with Source set to Note, the Note row holding the path of the note, and an Open note action below it](images/settings-profile-source-note.png)

![The Source row naming the text last read from a note that is missing, with No note at this path under the Note row](images/settings-profile-source-note-missing.png)

![The Dictionary profile row with a line naming the text the profile in use applies](images/settings-profile-picker-note.png)

![The Transcribe audio dialog rows for the participant and dictionary profiles, each naming the text it applies](images/transcribe-dialog-dictionary.png)

**Terms a note template collected.** A [note template](llm-post-processing.md#structure-with-a-template) part with `format="terms"` collects the names, acronyms and systems said in the recording. After a transcription run that collected some the dictionary in use does not hold yet, the notice that says where the transcript went gets an **Add new terms to the dictionary** button.

It opens a list of those terms, each with a switch, so the common words and names a model also collects stay out; **Add** appends the terms switched on to the dictionary profile the run used, one per line after its own, or to the end of its note when it is read from one, continuing the note's list. Terms already in the profile when the run ends, in any case and including its note and terms added from another run's notice meanwhile, and names in the run's participant profile are not offered. Neither are terms a part's `max` left out of the note.

The notice has no button when there is nothing new, when no dictionary profile is selected, or when **Advanced settings** is off. Only a transcription run makes the offer: [Structure transcript with a template](llm-post-processing.md#structuring-a-transcript-you-already-have) writes the terms into the note and offers none. A term that Markdown would read differently, such as `__init__`, is written in backticks so the dictionary reads it as offered.

![The Add terms to the dictionary dialog for dictionary profile Platform, with a switch for each of four collected terms, SLO and canary release switched on, above the Add and Cancel buttons](images/dialog-dictionary-terms.png)

Each engine consumes the list the way its own API supports:

- **Deepgram Nova-3** sends each term as a `keyterm` query parameter, Deepgram's keyterm prompting.
- **Deepgram Nova-2 and older** (Nova, Enhanced, Base) send each term as a `keywords` parameter, Deepgram's keyword boosting. Keyword boosting favors single words, so multi-word entries bias most reliably on Nova-3, Gemini, and Whisper rather than here.
- **Whisper API and local whisper.cpp** send the terms as the recognition prompt, the OpenAI `prompt` field and the whisper.cpp `--prompt` flag respectively; for the local engine that flag is placed before your extra args, so a `--prompt` you supply yourself still wins.
- **Google Gemini** folds the terms into the instruction text sent alongside the audio.

Provider request limits are enforced so a request never carries terms the engine would reject or silently ignore, and whenever some terms are left out a notice tells you it happened:

- **Deepgram Nova-3 accepts at most 100 keyterms and 500 keyterm tokens** in one request, so a longer glossary is trimmed to the first terms that fit both bounds; several long multi-word terms can reach the token limit well before 100 entries.
- **Deepgram Nova-2 and older accept at most 100 keywords** in one request, so a longer glossary is trimmed to the first 100 terms.
- **The Whisper prompt holds only about 224 tokens**, so a long list is trimmed to the terms that fit; the OpenAI API and local whisper.cpp share this bound.

Term length is measured conservatively (by byte count) so a glossary is never reported as applied while the engine quietly rejects or drops it. Short abbreviations, punctuation, and non-Latin scripts such as Cyrillic cost more tokens than their character count suggests, so with those a few terms fewer may fit than a plain character count would imply.

Deepgram's biasing depends on the selected **Deepgram model**, which is worth remembering when you change it:

- **The hosted Whisper models on Deepgram** (for example `whisper`, `whisper-medium`) support neither keyterm nor keywords, so the dictionary is not applied and a notice says so; choose a Nova model to bias recognition.
- **Keyterm prompting on Nova-3 targets English and Deepgram's multilingual configuration**, so biasing a specific non-English **Language** on Nova-3 may have no effect. See the [Deepgram keyterm documentation](https://developers.deepgram.com/docs/keyterm) for the current language coverage.

---

## Advanced two-pass transcription

**Advanced two-pass transcription** (experimental) is a sub-toggle of the **Advanced settings** master switch (**Settings > Advanced Audio Recorder > Transcription > Advanced settings**), sitting just below the dictionary profiles it reuses. It applies the method from _Whisper: Courtside Edition_ (arXiv:2602.18966) inside the plugin: instead of one recognition pass, the recording is transcribed twice.

Between the passes a team of LLM agents mines the first (draft) transcript for the meeting's domain context - the topic, proper names, domain jargon, and especially English technical terms and acronyms spoken inside another language - and assembles it into a compact hint that the second pass receives as a decoding bias. The second pass re-decodes the same audio leaning toward the right names and spellings while still checking against the acoustics; unlike an LLM edit of the text, it actually re-listens to the recording.

The mode targets the words a single pass gets wrong most stubbornly in, for example, Russian technical meetings: Russian proper names (rare, inflected, easily invented), professional jargon, and English terms and acronyms that a single pass transliterates ("кубернетис", "си ай си ди") or spells out. The agents put the canonical spellings (`Kubernetes`, `CI/CD`) into the second pass's hint, and the second pass asks for the language the first pass detected, so an English-heavy hint does not flip a Russian recording into English. Asking is not always enough: Mistral Voxtral reads no language hint at all, and any engine may detect afresh, so the language the second pass actually came back in is compared against the first pass's, part by part for a recording that is split, and a pass with any part that drifted is discarded in favor of the baseline.

**It is off by default and costs real money and time when on:** every file runs two engine passes (roughly 2x the engine cost and duration) plus four to six sequential LLM calls on the engine its own **Context agents engine** row names. That row sits beside the two-pass toggle, so this mode can run on a different service from post-processing. A keyword-biased engine such as Deepgram reads only a keyterm list, so it runs two fewer of them, skipping the topic and sentence agents it does not need.

On a cheap LLM model the money is small, but the sequential calls add latency. Turn it on for the recordings where names and terminology matter, and leave the normal single pass for everything else. The regular LLM post-processing still runs afterwards, on top of whichever pass won.

Because that choice is usually made per recording, the **Transcribe audio** dialog carries its own **Advanced two-pass transcription** toggle that overrides this saved setting for a single run: enable the pricier pass for one important meeting, or skip it for a routine file, without changing the default. The toggle defaults from your saved setting, and the length safeguard stays in the settings tab.

How the engines receive the bias mirrors the [dictionary](#biasing-recognition-toward-your-own-terms) plumbing: the Whisper API and local whisper.cpp get one natural sentence in the audio's language (their prompt weights its last tokens most, so the most valuable terms go at the end), Deepgram Nova models get the terms as keyterms/keywords ahead of your dictionary profile's terms, and Gemini gets the context folded into its instruction text. A Deepgram hosted Whisper model cannot bias at all, so the mode degrades to a normal single pass and a notice says so - before any LLM is called.

The advanced mode is the two-pass form of the same dictionary biasing, not a separate feature: it reuses the terms from your selected [Dictionary profile](#biasing-recognition-toward-your-own-terms) as its context candidates rather than a second glossary, so curating one dictionary improves both the single pass and the advanced mode. Only the terms the first draft gives evidence for are kept, so an off-topic dictionary cannot inject words into a transcript.

One sub-setting appears while the mode is on:

- **Second-pass length safeguard** - the biased pass is kept only when its text is at least this fraction (default 0.8) of the first pass's. Over-correction - a biased decode dropping content - is the method's main failure mode, and a suspiciously short second pass is discarded in favor of the baseline. The language check needs no setting of its own and always applies.

The whole mode is best-effort by construction: a failed agent, a failed second pass, a too-short result, and a pass that came back in another language all keep the first pass's transcript, so it can never lose a completed (and paid) transcription. Diarization, speaker grouping, and `#t=` timecode links work on top of whichever transcript is kept.

---

## Output: where the transcript goes

Pick where the transcript lands with **Destination**:

| Destination option                       | What it does                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Insert into note**                     | Render the full transcript Markdown into the note the recording was reached from.                       |
| **Save to file**                         | Write a sidecar transcript file next to the audio.                                                      |
| **Note and file**                        | Do both - insert the Markdown and write the sidecar file.                                               |
| **Save to file and link it in the note** | Write the sidecar file and insert a link to it into the note (instead of pasting the whole transcript). |

In-note output works in every view mode. A note you are **editing** (Live Preview or Source mode) takes the transcript at the cursor, through the editor, so it can be undone there. A note in **Reading view**, which has no cursor, and a note that was closed while the run was going are written through the vault instead: the transcript goes under the embed of the recording when the note has one, and at the end of the note otherwise. A completed transcript is **never silently dropped**: if the note cannot be written at all (it was deleted during the run, for example), the plugin writes a sidecar file as a fallback and the notice tells you what happened. If the audio file itself is the active pane (as with the **Transcribe audio** command), an in-note-only destination is downgraded to a file up front, so the run does what it can without a misleading "could not insert" outcome.

**File formats** (shown when the destination is anything other than note-only):

| Format option                   | Extension          | Contents                                                                     |
| ------------------------------- | ------------------ | ---------------------------------------------------------------------------- |
| **JSON (full data + speakers)** | `.transcript.json` | Full structured data: segments, speakers, and word-level timings.            |
| **SubRip (.srt)**               | `.srt`             | Standard subtitle cues with `HH:MM:SS,mmm` timing; speaker as a line prefix. |
| **WebVTT (.vtt)**               | `.vtt`             | WebVTT cues with `HH:MM:SS.mmm` timing; speaker as a line prefix.            |
| **Plain text (.txt)**           | `.txt`             | Readable lines, each prefixed with `[timecode]` and the speaker.             |

The sidecar is written **next to the audio file**, sharing its base name (JSON uses a `.transcript.json` suffix so it is not mistaken for other JSON). If a file with that name already exists, a numeric suffix is appended to avoid overwriting it.

**Word-level timestamps** only appear in the **JSON** output, and which engine gives them is not the toggle's to decide: **Whisper API** requests per-word timings when it is on, **Deepgram** and **AssemblyAI** return them on every run whatever it says, and **Google Gemini**, **Mistral Voxtral**, and **local whisper.cpp** return segment-level timing only. The toggle is therefore live on Whisper API alone, and on the other five it is shown disabled, sitting in the position that engine will actually produce and with that engine's own behaviour named under it, so a run never promises a words array it will not produce. Your choice is kept while another engine is selected and takes effect again on Whisper API.

With the default templates and timestamp links on, a diarized transcript renders like this:

```markdown
## Transcript

[[recording.webm#t=0:00]] **Speaker 1** Thanks everyone for joining today's sync.
[[recording.webm#t=0:04]] **Speaker 2** Happy to be here, let's get started.
```

Each timestamp is a clickable link that seeks the [enhanced player](audio-player.md#timecode-links) embedded above it to that position.

---

## In-note formatting

When the transcript is rendered into a note (**Insert into note** or **Note and file**), its layout is fully configurable under **Transcript output**:

| Setting                        | Description                                                                                             | Default                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **Note heading**               | Heading inserted above the transcript. Leave empty for none.                                            | `## Transcript`                |
| **Include timestamps**         | Render a timestamp at the start of each line.                                                           | On                             |
| **Timestamps as player links** | Render each timestamp as a `#t=` link that jumps the [enhanced player](audio-player.md#timecode-links). | On                             |
| **Include speakers**           | Render the speaker label on each line (diarization-gated).                                              | On                             |
| **Merge speaker turns**        | Combine consecutive segments from the same speaker into one line (diarization-gated).                   | On                             |
| **Timestamp format**           | Template wrapping the timecode; `{time}` is the (possibly linked) code.                                 | `{time}`                       |
| **Speaker format**             | Template wrapping the speaker label; `{speaker}` is the name (diarization-gated).                       | `**{speaker}**`                |
| **Line format**                | Arrangement of the three parts; tokens `{timestamp}`, `{speaker}`, `{text}`.                            | `{timestamp} {speaker} {text}` |

How the templates compose: each line takes its **timestamp** (wrapped by **Timestamp format**) and its **speaker** (wrapped by **Speaker format**), then arranges them with the **text** using **Line format**. Empty fragments disappear cleanly and surrounding whitespace is collapsed, so a missing speaker or a disabled timestamp leaves no stray gap.

- **Timestamps as player links** turns each timecode into a vault link with a `#t=` offset that jumps the enhanced player to that position - click a line to hear it. See [timecode links](audio-player.md#timecode-links). Avoid wrapping `{time}` in `[ ]` in the timestamp format while links are on, since the link already delimits the timecode.
- Any `[[…]]` or `![[…]]` that appears inside transcribed text or a speaker label is escaped, so transcript content never renders as an unintended link or embed.

---

## The Transcribe dialog (per-run overrides)

When you run **Transcribe audio** from the context menu or the command palette, the dialog lets you override the global defaults **for that run only** - your saved settings are never changed. The dialog shows the source file name, four rows up front, and the estimated cost above the **Transcribe** button:

- **Preset** - sets every option of the run at once from a named set, the ones under **More options** included. See [Transcription presets](#transcription-presets).
- **Language** - `auto`, an ISO code, or several codes separated by commas.
- **Participant profile** - shown only when the run will actually produce speaker labels. Picks the roster of names stored with this recording, so **Rename speakers** suggests the right people afterwards. The last pick is remembered and also applies to transcribe-on-save; profiles are created in the rename dialog. See [Naming speakers](#naming-speakers). It follows **Speaker diarization** under **More options**.
- **Destination** - Insert into note / Save to file / Note and file / Save to file and link it in the note.

Every other option sits in a collapsed **More options** block below them; click it to expand. It stays open while you change options, and opens by itself when the saved engine cannot run on this device, so the reason **Transcribe** is disabled is in view:

- **Transcription engine** - switch engine for this run.
- **Speaker diarization** - request speaker labels (enabled only when the chosen engine can diarize).
- **Word-level timestamps** - per-word timing (JSON output only). Live on Whisper API; on the other engines it shows what that engine will do and cannot be changed.
- **Advanced settings** - a master switch (off by default) that reveals the term-biasing controls for this run; with it off the recording transcribes in one plain pass with no biasing. When on it shows a **Dictionary profile** picker (choose a named profile to bias this run, or None) and an **Advanced two-pass transcription** toggle (the experimental context-biased two-pass mode, roughly 2x the engine cost plus LLM calls, reusing the Dictionary terms above and leaving its length safeguard in the settings tab).
- **File format** - shown when the destination is not note-only.
- **Include timestamps** and **Include speakers** - shown only when the destination renders Markdown into the note (Insert into note / Note and file); **Include speakers** is diarization-gated.
- **LLM post-processing** - toggle it on, and pick the **Post-processing task** (Clean up / Summarize / Translate / Custom / Structure with a template) for this run. Below it, the profile the task uses can be picked for this run: the **Note template profile** for a template, the **Summary prompt profile** for a summary, and so on. The pick is remembered as the default for the next run and for transcribe-on-save. With a template, **Template output** chooses for this run whether its note goes into the recording's note or a note of its own.
- **Generate chapters after transcription** - shown when auto chapters are enabled; asks the LLM for titled chapters after transcribing. Turned on, it adds a **Chapter guidance profile** picker for the guidance this run uses.

The detailed in-note templates (note heading, timestamp/speaker/line format) stay in the **settings tab**, and so does everything about a service itself, since a credential cannot be entered safely in a transient dialog: each engine's endpoint, key, model catalogue, and token ceiling belong on its page under **Engines**. Whatever you set in those template and provider fields is applied as configured.

Options toggled mid-run do **not** change an in-flight job: the run snapshots its options when you press **Transcribe**, so edits only affect the next attempt after a failure.

![The Transcribe audio dialog with the Preset row set to Default (general settings) beside its Update preset, Save as a new preset and Edit presets buttons, the Language, Participant profile and Destination rows, and the collapsed More options block below them, above the Transcribe, Minimize and Close buttons](images/transcription-dialog.png)

![The same dialog with the More options block open, listing Transcription engine, Speaker diarization, disabled Word-level timestamps, Advanced settings, Dictionary profile, Advanced two-pass transcription, File format, Include timestamps, Include speakers, LLM post-processing, Post-processing task, the Cleanup prompt profile that task uses, and Generate chapters after transcription](images/transcription-dialog-advanced.png)

### Transcription presets

A preset keeps every option of one kind of recording under a name: the engine and its model, the language, speaker labels and the participant profile, the dictionary and the two-pass mode, where the transcript goes and how it is laid out, the post-processing engine, its task and a prompt profile for each task, the note template, and the chapters with their engine and guidance. A language lesson, a daily sync of one team and a weekly meeting of another can each have one, and picking it in the **Preset** row sets all of it at once.

![The Transcribe audio dialog with the Polish lesson preset picked in the Preset row and the Language row below it holding pl, uk](images/transcription-dialog-preset.png)

The row behaves as follows:

- Picking a preset sets every row of the dialog to what the preset holds, the ones under **More options** included. A second pick keeps nothing of the first, and **Default (general settings)** goes back to the settings as they stand.
- A row changed after the pick applies to that run only, and the Preset row names what was changed. **Update preset** (the save icon) keeps those changes in the preset, and leaves its other lines as they were.
- **Save as a new preset** (the copy icon) stores the options as the dialog shows them under a name you give. That is the quickest way to make a preset: set the dialog up once for a lesson, and save it.
- **Edit presets** (the gear icon) opens the settings, where the presets are kept.
- The pick is remembered. The dialog opens on it next time, which includes the transcription a recording starts on its own.
- A preset that cannot be applied, for example one naming a profile that was deleted by hand in its text, says why on the row and changes nothing.

What the dialog fits to the note at hand is not counted as a change: a run with no note open writes a file instead of into a note, and a note's tag, folder or `note-template` property picks its template, as [Which template a run applies](llm-post-processing.md#which-template-a-run-applies) describes.

Presets are kept in the **Presets** block, right under the transcription block: **Settings > Advanced Audio Recorder > Transcription > Presets > Transcription presets**. **Default preset** above that entry is the preset the dialog opens with, and the entry shows how many presets there are.

The list shows each preset with its engine, language, speaker labels, task and chapters, and **Add profile** creates a new one holding the settings as they stand.

Each preset has a page of its own with a row for every option, grouped as the settings group them: **Recognition**, **Advanced**, **Transcript output**, **LLM post-processing** and **Chapters**. Picking an engine on that page gives the preset the model the settings have for that engine, and the model rows offer the models listed for each engine under **Engines**. A page also has **Duplicate profile**, which copies the preset under a new name, as well as rename and delete.

![The page of the Polish lesson preset with its Default preset switch on, the Source row set to typed text, and the Recognition block holding Google Gemini as the Transcription engine, gemini-4-hydrogen as the Transcription model, pl, uk as the languages and speaker diarization on](images/settings-preset-page.png)

Renaming a participant, dictionary, prompt or chapter profile renames it in every preset naming it, and deleting one leaves those presets with none of that kind, so a preset never names a profile that is gone.

A preset holds every option, so a change to the general settings does not change what a preset does. A preset saved by an earlier version, which named only some options, is given the rest when the plugin loads, as the run it made had them then.

The preset is kept as text, one option per line as `name: value`, with the names the [transcribe command](command-line.md) takes; a line starting with `#` is a remark. A preset can take that text from a note, as [Biasing recognition toward your own terms](#biasing-recognition-toward-your-own-terms) describes for a glossary; its page then shows the note rather than the rows, and the dialog leaves it to the note. Text that does not read as a preset is shown on the page as text, with what is wrong in it, until it is mended:

```text
engine: gemini
model: gemini-4-hydrogen
language: pl, uk
diarize: on
postprocess: on
task: cleanup
cleanup: Language lesson
```

The plugin ships a **Language lesson** preset that picks Google Gemini, speaker labels and the Language lesson cleanup profile. Set its **Language** row to the languages of your own lessons.

#### Presets kept as template files

A preset can also be a **template file**: a Markdown note in the vault that holds the options of the run and the [note template](llm-post-processing.md#structure-with-a-template) its transcript is structured with, so the two are edited together and cannot drift apart. Set the preset's **Source** row to **Template file** and pick the file in the **Template file** row; **Open template file** opens it. The file is edited in the vault like any other note and the plugin never writes to it. It is read again as each run starts and followed through renames and moves, as a note-backed profile is.

![The page of the Daily sync preset with the Source row set to Template file and naming Templates/Daily sync.md, the Template file row holding that path, the Open template file row, and the Recognition block shown read-only, where Transcription engine, Language, Speaker diarization and Participant profile say Set by the template file and Transcription model, Translate speech to English and Word-level timestamps say Not in the file: follows the general settings](images/settings-preset-template-file.png)

The file's `aar` property holds the options, one key per option, named as the [transcribe command](command-line.md) and a typed preset name them. Its text below the properties is the note template, in the same syntax as a note template profile. Every other property belongs to the file and is left alone.

<!-- prettier-ignore -->
```markdown
---
aar:
  engine: deepgram
  language: en
  diarize: true
  participants: Platform team
  dictionary: Platform terms
  chapters: on
tags: [meeting/daily]
---
# {{title}}

{{#part "summary" format="bullets" max=5}}
The main decisions of the sync.
{{/part}}

## Transcript

{{transcript}}
```

- An option the file does not state follows the general settings, unlike a typed preset, which states every option.
- A file with text below its properties structures the transcript with that text: the run turns on LLM post-processing, sets the task to the note template, and applies the file's text as the template. An `aar` key for `postprocess`, `task` or `template` decides that option instead, so `task: summary` summarizes. A file with nothing below its properties sets the options alone.
- The template of the file comes before the note's own `note-template` property, tags and folders, since the file stands for the whole run. A template picked for the run in the dialog or with `template=` still wins (see [Which template a run applies](llm-post-processing.md#which-template-a-run-applies)).
- A value YAML reads as a switch, a number or a list is written as the command line takes it: `true` is `on`, and `[pl, uk]` is `pl, uk`. A key that is no option, or a value an option refuses, is shown on the preset's page with what is wrong, as for a typed preset. Properties that are not valid YAML are reported with the line and column the YAML reader stopped at, and an `aar` property holding a single value rather than keys says so.
- The preset's page shows a row for every option, as the run will have it, without letting it be changed there. Each row says whether the file sets it (_Set by the template file._), its note template decides it (_Set by the file's note template._), or it follows the general settings (_Not in the file: follows the general settings._). The **Template variables** row checks the file's text as it checks any note template.
- In the dialog, the **Preset** row names the file, says that the options it leaves out follow the general settings, and, when the run structures with it, that its text is the note template. **Update preset** is off, because the options live in the file; **Save as a new preset** keeps the options as the dialog shows them as a typed preset.
- `preset=<name>` on the command line runs a template file the same way, and an option typed beside it wins.

Until a file is picked, a preset switched to **Template file** keeps its typed options in force and shows no rows for them, and nothing is stored, so closing the settings first returns the page to where it was. Switching **Source** back to **Typed text** keeps the file's options as the preset's typed options, and the note template stays in the file.

---

## Progress and minimizing

While a transcription runs, the dialog shows a **progress bar**, a live **elapsed-time counter**, and a status label that reports the current stage (preparing audio, transcribing a part, post-processing). The buttons let you control the run:

- **Cancel** - stops the run at once, and nothing it would have written is saved. Every request goes through Obsidian's own request channel, which no provider's browser (CORS) policy can refuse and which never sends a request body twice, but which cannot be stopped mid-flight. A request already sent therefore runs to its end in the background and its answer is dropped, so the provider may still bill a part that was being uploaded or transcribed when you pressed **Cancel**. No further request is sent after it. Every model call the run makes answers the same signal, so a Cancel pressed during [LLM post-processing](llm-post-processing.md), the context agents, or a pause between retries ends the run there too.
- **Minimize** - sends the job to the status bar so you can keep working. The status bar then shows live transcription progress; **click it** to reopen the dialog. It is a button, so it can also be reached with the keyboard and pressed with Enter or Space, and a screen reader announces it as **Restore transcription window**. **Closing** the dialog instead of minimizing **cancels** the running job.
- **Recording takes precedence** in the status bar, so an active recording's status is shown first and the transcription progress reappears once recording finishes.

Each network request - one part of a long recording, or a whole-file upload - is bounded by the **Request timeout** (default **10 minutes**, range **1-60**), so a stalled request fails that part and is reported rather than hanging the run. Underneath this cap, a whole-file upload scales its own timeout with payload size, so a large but healthy upload is not aborted prematurely; the **Request timeout** value is the ceiling.

When a long recording is split into several parts, parts that fail are reported and the parts that succeeded are still kept - a `> [!warning]` callout names the missing stretch in the inserted Markdown, and a notice explains what was lost. Only if **every** part fails does the whole run fail with the first error.

A part whose transcript overruns the model's **output-token limit** (which Gemini can hit on dense speech) is not discarded: it is automatically split into smaller halves and retried, down to a minimum segment length of one minute. Each retry is a separate, normally billed API request; only a segment that is truncated even at the minimum length is reported as missing.

---

## Transcribing a folder

Right-click a folder and choose **Transcribe every recording in this folder** to queue all the recordings in it, including those in the folders under it. The dialog that opens lists what will run and roughly what it will cost, so a month of recordings is approved once instead of opened one at a time.

The same action is the palette command **Transcribe every recording in a folder**, which asks for the folder in a picker listing every folder that holds a recording. From a terminal, `advanced-audio-recorder:transcribe-folder` queues a folder and `advanced-audio-recorder:queue` shows and drives the queue - see [Command line](command-line.md#folders-and-the-transcription-queue).

The queue runs **one recording at a time**. The engines it calls are paid, rate limited, and slow on a long recording, and firing a folder's worth of requests at once is the way to be refused by all of them at once. Each recording's state is shown as it goes: waiting, transcribing, done, or failed with the reason the engine gave. A recording that fails does not stop the rest.

While it runs you can **pause** it, which lets the recording in flight finish and starts nothing after it, **resume** it, or **drop** a single entry. The dialog can be closed at any point: the queue keeps running, and **Show the transcription queue** in the command palette brings it back.

The queue is kept **in the plugin folder**, not in your settings, so it survives closing Obsidian. On the next start, a queue with work left in it is **offered back** rather than simply resumed, because carrying on spends money and reopening Obsidian is not a decision to spend it. Declining leaves the queue where it is; the offer comes back next time. A recording that was mid-transcription when the window closed goes back to waiting, since nothing will finish it.

Every queued run counts into the **"Spent this session"** total by the same rules a single run follows: what the provider reported, or the estimate when it reported nothing, marked as an estimate either way. The estimate the dialog shows beforehand is coarser: it prices a typical recording rather than measuring each one, since reading a folder of recordings to price them would cost more than the number is worth.

With [**Generate chapters after transcription**](#auto-chapters) on, each queued recording gets its chapters once its transcript is written, and the estimate the queue dialog shows includes the chapters for every recording. The queue waits for a recording's chapters before it starts the next recording, so it sends one paid request at a time. A pause takes effect once the recording in progress has its chapters, and disabling the plugin stops the chapters in progress along with the transcription.

---

## Transcribing the parts that failed

A recording longer than the engine takes in one request is sent in parts, and a part can fail on its own: a rate limit, a provider fault, a request the engine refused. The run keeps every part that came back rather than throwing the transcript away, warns about the gap in a callout, and **records what it lost** in the recording's sidecar, with the time bounds of each missing part and the reason the engine gave.

The callout names every missing part with the same reason, so it is still in the note after the notice that also showed it has closed. A part Gemini answered with timecodes outside it twice is listed too, since only some of its lines are in the transcript. A run of a 24-minute recording whose first part the model refused starts with:

```markdown
> [!warning] Transcription incomplete: the 0:00-12:06 segment is missing from the transcript below, in whole or in part.
>
> - The 0:00-12:06 segment: Gemini blocked the request (OTHER) and returned no output. Adjust the input or check the provider content policy.
```

**Transcribe the parts that failed**, in the recording's context menu, the editor menu of its embed, and the command palette, sends **exactly those parts again** and splices what comes back into the transcript already written. The part boundaries are a pure function of the recording's length and the engine's limit, so the same recording is cut the same way every time and the part that failed is the part that is asked for. That is what makes this a top-up rather than a second run: you are billed for the missing minutes, not for the whole recording.

What it does with the result:

- The stretches that were sent are **replaced wholesale** by what came back for them, and everything outside those stretches is left untouched. The decision is made by stretch rather than by comparing segment starts, because a chunk size or an engine changed since the first run moves the part boundaries: the parts that already succeeded would then come back a few tenths of a second off, and a proximity test would read them as new segments and write the same speech into the transcript twice. Anything you edited by hand inside a retried stretch is overwritten along with the rest of it. A stretch that fails again and brings nothing back keeps what it held, so the lines a part kept when its timecodes did not fit are not lost to a second failure.
- Every transcript file the run wrote is **rewritten** with the completed transcript, each in the format it was written in. No second set of files appears beside the first.
- The note the run **inserted the transcript into** is filled in place, whatever the destination: **Insert into note** and **Note and file** alike. The recovered lines are rendered with the line, speaker and timestamp formats the note was written with, and each one lands between the lines around the gap by the timecode link it opens with.

    Only the transcript's own section is read, from the heading it was inserted under, or from its callout when there is no heading, to the next heading, so a timestamp link you copied into your own text elsewhere in the note and the translation below the transcript are never taken for its lines. Only the lines whose timecode lies inside a retried stretch are replaced, so a line you reworded or a remark you added anywhere else stays as you left it, and the incomplete-transcription callout is rewritten with what is still missing or removed once nothing is.

    A line in the very second a part starts or ends in is kept, because it may belong to the neighbouring part, and a line doubled at that seam is easier to remove by hand than a deleted one is to restore. Only the notes of the run that lost the parts are touched: a note an earlier run wrote holds other text in those stretches.

- What still fails is recorded again, so the action can be run once more later; a run that comes back whole clears the record.
- The speaker names you assigned are **re-applied** to the recovered segments, exactly as a full re-run applies them, so a topped-up transcript does not call the same person both by name and by the engine's own label.
- No **cleanup, custom, or translation pass** runs over the top-up. It reads segments and writes them back, so what you pay for is the engine time on the missing minutes and nothing else.
- When the recording has generated chapters and [**Auto chapters**](#auto-chapters) is enabled, a top-up that recovered at least one segment **generates the chapters again** from the completed transcript, or from the lines of the note it filled in when the run wrote only a note, in the background as after any run, so the stretch it filled is chaptered too. It goes by the chapters the recording holds rather than by **Generate chapters after transcription**, so chapters a run made because the Transcribe dialog turned them on for that run are corrected as well, and a recording without generated chapters gets none. Bookmarks and chapters you placed by hand are kept, as on every regeneration. A top-up that brought nothing back leaves the chapters as they are and makes no LLM request, since the transcript did not change.
- A translation is left alone: it is a second document, and completing it is the [translation task's](llm-post-processing.md) job rather than the engine's.

A run that lost the minute from 1:00 to 2:00 and inserted its transcript into a note, edited by hand since, reads:

```markdown
> [!warning] Transcription incomplete: the 1:00-2:00 segment is missing from the transcript below, in whole or in part.
>
> - The 1:00-2:00 segment: rate limited

[[standup.webm#t=5|0:05]] The opening, reworded by hand.

My own remark.

[[standup.webm#t=125|2:05]] the closing
```

After a top-up that brought that minute back, the callout is gone, the remark is still under the line it was written under, and the recovered line sits in time order:

```markdown
[[standup.webm#t=5|0:05]] The opening, reworded by hand.

My own remark.

[[standup.webm#t=65|1:05]] the middle

[[standup.webm#t=125|2:05]] the closing
```

The notice then reads "Recovered 1 segment and updated 1 note."

Three limits are worth knowing:

1. The top-up places what came back by the **timecode links** the note's lines open with, so a note written with **Include timestamps** or **Timestamps as player links** off, or one whose links an LLM pass or an edit removed, has nothing to place by. With no JSON file to complete either, the top-up says so before it sends anything, and you are not billed. When a JSON file is there, the file is completed, the note is left as it was, and the notice says which note was kept and why.
2. A run that wrote **only subtitles or plain text** to disk and no note leaves nothing a top-up can complete, because those formats drop the timings and the speakers: it says so, and setting **File format** to JSON or **Destination** to **Insert into note** makes every later run leave behind what a top-up needs.
3. A recording small enough to go in **one request** has no smaller unit to re-send, so a failure there is reported as one to transcribe again in full.

The action is offered on every recording, because whether anything is missing cannot be known without reading the sidecar: a recording with nothing missing is simply told so.

---

## Cost estimates

Cloud transcription is a paid API call, and nobody likes a surprise bill. With **Show cost estimates** on (the default, under **Settings > Advanced Audio Recorder > Transcription**), the **Transcribe audio** dialog makes the spending visible:

- **Before the run**, the dialog shows an **Estimated cost** breakdown priced from the recording's duration. That duration is read from the container headers, which costs almost nothing. A file whose headers carry no duration, as a recording written live often does, is decoded instead, so the estimate appears either way.

    It lists one line per billed step of the run, assembled automatically from the features you have enabled: the transcription pass itself, a second transcription pass when the **Advanced two-pass** mode is on (so the transcription roughly doubles), the LLM **context agents** that run between those passes, the [LLM post-processing](llm-post-processing.md) pass, and the **auto chapters** generation, each shown only when it will actually run. The priced lines are summed into a total labelled as this run's estimate, so the number reflects the whole run rather than one stage.

    Deepgram, the Whisper API, Voxtral, and AssemblyAI are priced per audio minute, with AssemblyAI's extras for speaker labels and keyterms added when the run asks for them, and Gemini is priced from its audio-token rate (about 32 tokens per second of audio). The LLM steps are priced from the transcript's token size and the selected model, and the post-processing line is sized by the LLM task, because a summary answers with a fraction of the transcript where a cleanup rewrites all of it.

    Changing any control in the dialog that alters what the run will do re-prices the estimate immediately, whether that is the engine, an enabled feature, or the LLM task. The model itself is picked in the settings tab, since the dialog does not offer it.

- **During a long multi-part run**, a live "Cost so far" line accumulates what the completed transcription parts actually billed.
- **After the run**, a notice reports the transcription cost together with the running session total, and the dialog shows a **Session spending** block under its own heading. **"Spent this session"** is a per-session counter of everything priced since Obsidian started, kept per engine, and the block states that the run estimated above is not counted in it yet. The line names what the total is made of: runs that could not be priced at all, and steps whose figure is an estimate rather than a count the vendor reported.

Below the breakdown, a **Check current pricing** line links straight to the pricing page of each provider the run uses, so the built-in rates are one click from the authoritative numbers. The transcription cost is computed from what the provider **actually reported billing for** - Deepgram's, OpenAI's and AssemblyAI's billed audio duration, Gemini's token counts split by modality (audio input and the text prompt are billed at different rates) - and falls back to the duration-based estimate when a provider reports nothing.

Estimates use **built-in, approximate pay-as-you-go rates** for the common models (`whisper-1`, Groq's `whisper-large-v3`(-turbo), Deepgram `nova`/`enhanced`/`base` and its hosted Whisper models, Gemini 2.5, 3.x and 4, the Voxtral models, the two AssemblyAI models, and the OpenAI, Anthropic, Gemini, Mistral, and DeepSeek post-processing models); providers change prices, so always verify against the linked pricing page. A model the plugin has no rate for shows "no built-in rate" instead of a wrong number, and such runs are counted separately in the session total rather than silently added as zero. The **local whisper.cpp engine is free** and shows no cost.

The LLM steps (context agents, post-processing, auto chapters) are counted in the session total too, and they are priced the same way the transcription is: every post-processing vendor returns the token counts it billed in the same response the text comes from, so a completed step is recorded at **what it cost** rather than at what it was expected to cost. A step whose answer the vendor cut at the output token limit fails, yet the vendor billed that answer, so it is recorded the same way. Reasoning tokens, which the models that produce them report separately, are billed at the output rate.

The pre-run estimate is the fallback, used for a model with no built-in rate and for a vendor that reported no counts, and the session line says how many steps were priced that way, so an estimate is never presented as a measurement.

---

## LLM post-processing

After transcription, you can optionally pass the transcript through an LLM to **clean up** punctuation and formatting (preserving wording, timestamps, and speakers), **summarize** it into key points and action items, **translate** it into another language, or apply a **custom instruction**. Five providers are available, each with its own default model, and OpenAI is the one selected out of the box:

- OpenAI runs `gpt-6.1-terra` by default.
- Anthropic runs `claude-opus-5-5` by default.
- Google Gemini runs `gemini-4-hydrogen` by default.
- Mistral runs `mistral-medium-latest` by default.
- DeepSeek runs `deepseek-flash` by default.

The OpenAI, Gemini, and Mistral keys are shared with the matching transcription engines, while Anthropic and DeepSeek keep keys of their own.

LLM post-processing is **best-effort**: a failure (bad key, network, timeout) falls back to the raw transcript rather than discarding completed work.

This is a feature in its own right - see the full guide: **[LLM post-processing](llm-post-processing.md)**.

---

## Auto chapters

With **Auto chapters** enabled (under **Settings > Advanced Audio Recorder > Transcription > Auto chapters**), the plugin can ask the configured LLM to divide a transcribed recording into titled chapters. The chapters are written to the recording's marker sidecar and appear in the enhanced player's [markers and chapters](audio-player.md#markers-and-chapters) window, where they behave exactly like chapters you add by hand (seek-bar boundaries, prev/next navigation, rename, delete).

Two ways to run it:

- **On demand** - the **Generate chapters from transcript** action in the recording's context menu, the editor menu of its embed, and the command palette. It opens a dialog where you pick the chapter guidance profile and the chapters engine and model for this run, and see an up-front estimate of the LLM cost before generating.

    It requires an existing transcript: the outputs recorded in the recording's sidecar are consulted first (transcript files in JSON, SRT, VTT, or plain text, then recorded notes scoped by their timecode links). A note that went through an LLM **Clean up** or **Custom** pass is read like any other, because that pass is asked to keep the timestamps on their original lines and its note therefore still parses; one that was truly restructured simply yields no timecoded lines and loses to whichever note has more of them.

    When the recorded outputs yield nothing - none recorded, or every one since deleted, unreadable, or left without a single timecoded line - the plugin falls back to scanning for transcript files next to the audio and referencing notes, so a transcript that exists on disk is still found. Without one, the dialog explains there is nothing to chapter and asks you to transcribe first.

- **After each transcription** - turn on **Generate chapters after transcription** (also offered as a per-run toggle in the Transcribe dialog, where a compact **Chapter guidance profile** picker appears next to it). Chapters are then generated in the background from the fresh transcript once each run finishes, without delaying the transcript output. Generated chapters, however they were made, are generated again after [a top-up of the parts that failed](#transcribing-the-parts-that-failed) that recovered any of them.

How the recording is divided is steered by a selected **chapter guidance profile**. The plugin ships a **Default** profile with general splitting guidance, and you can edit it, add profiles for specific cases (a meeting split by agenda item, a lecture by topic, an interview by question), and pick the one that fits the recording before generating. The selected profile's text is appended to the fixed chapter prompt, so it shapes the division and the titles without being able to change the strict response format the plugin validates. Selecting **None** leaves the base prompt alone. A guidance profile can also be read from a note through its **Source** row, as described under [Biasing recognition toward your own terms](#biasing-recognition-toward-your-own-terms), and its text is then appended exactly as the note holds it.

The LLM's response is validated before anything is written, and the validation is a real check on the times rather than blind trust in the model. Chapter times must fall inside the recording's transcript, and the model is told the recording's length so it spreads chapters across the whole timeline instead of bunching them at the start. Chapters that land closer together than a minimum spacing (about twenty seconds on a normal recording, relaxed for a short clip) are dropped, so a model that returns a run of one- or two-second chapters cannot produce them. Empty or malformed entries are dropped, and an unusable response leaves the markers untouched. Re-running replaces only the previously **generated** chapters - bookmarks and chapters you created manually are never modified, and a generated chapter landing on top of a manual one is skipped.

Auto chapters names its own engine on the **Chapters engine** row beside its switch, so it can run on a different service from [LLM post-processing](llm-post-processing.md); that service is set up once on its page under **Engines**, where its key, model, and token ceiling live. The on-demand dialog exposes the same engine and model, so you can switch them for a run without leaving the dialog; generating keeps that choice as the chapters engine and saves the model on the engine it generated with, while cancelling leaves both unchanged and post-processing untouched either way. Only the engine that ran is saved, so a provider you merely switched through keeps the id it had.

The dialog stays open while the generation is in flight and offers a **Cancel**, because chaptering is a paid call over a transcript that can run to thousands of lines. Dismissing the dialog with Escape or its close control stops the run exactly as the button does, and a run stopped either way writes no chapters and reports itself as cancelled.

The engine that does run is a different matter, and the dialog says so before you choose. An engine serves one model catalogue, and an engine that both transcribes and answers prompts therefore serves one catalogue for both jobs, which is what Gemini does: the model you pick for a chaptering run is literally the field transcription reads, so choosing a cheaper one to title some chapters also changes what the next recording is transcribed with. Where that applies, the engine row spells it out; an engine that only answers prompts, such as OpenAI or Anthropic, has a catalogue nothing else reads and the row stays silent.

The **Auto chapters** block and the **Engines** entry stay in settings when **Enable transcription** is turned off, because the chapters action is offered on any recording that already carries a transcript. A vault that has stopped transcribing new recordings can still chapter the old ones, and the engine that does it still needs a key, an endpoint, and a model, so the rows that hold them stay reachable. Only **Generate chapters after transcription** goes away, since there are no transcriptions left for it to follow.

---

## Security and storage

- **API keys** are kept in Obsidian's keychain (**Settings > Keychain**) **on this device**, not in the plugin's `data.json`, and are **never written to diagnostics** output.
- **`data.json` holds only the ID** of each linked secret, so syncing it does not copy your keys. The keychain does not sync either, so a second device needs each key linked once under the same ID. A key moved from an earlier version stays in `data.json` until Obsidian next starts and finds it in the keychain.
- **Local whisper.cpp keeps everything offline** - no key, no upload, no network request - for the most privacy-sensitive recordings.

---

## Settings reference

All transcription settings live under **Settings > Advanced Audio Recorder > Transcription**. The global and output settings:

| Setting                             | Description                                                                                                                               | Default                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **Enable transcription**            | Master toggle that reveals the rest of the section.                                                                                       | Off                            |
| **Transcribe after recording**      | Auto-transcribe each saved recording (first file only).                                                                                   | Off                            |
| **Show cost estimates**             | Show an approximate API cost before a run and a running session total (cloud engines only).                                               | On                             |
| **Transcription engine**            | Whisper API / Deepgram / Google Gemini / Mistral Voxtral / AssemblyAI / Local whisper.cpp.                                                | Whisper API                    |
| **Language**                        | `auto` to detect, an ISO code (`en`, `ru`, `es`), or several separated by commas (`pl, uk`). Ignored by Voxtral, which detects it itself. | `auto`                         |
| **Speaker diarization**             | Request speaker labels (Deepgram, Gemini, Voxtral and AssemblyAI, and Whisper API once **Endpoint returns speaker labels** is on).        | Off                            |
| **Participant profile**             | Roster offered by default in the Transcribe dialog (shown while diarization is on).                                                       | None                           |
| **Translate speech to English**     | Write the recording down in English whatever was spoken (Whisper API only).                                                               | Off                            |
| **Word-level timestamps**           | Per-word timing in JSON file output. Selectable on Whisper API, the one engine that reads the request.                                    | Off                            |
| **Request timeout**                 | Minutes before one request is aborted and reported (cloud engines only). Range 1-60.                                                      | 10                             |
| **Local run timeout**               | Minutes before the local whisper.cpp process is stopped (that engine only). Range 1-720.                                                  | 120                            |
| **Default preset**                  | Preset the Transcribe dialog opens with (see [Transcription presets](#transcription-presets)).                                            | Default (general settings)     |
| **Advanced settings**               | Master switch revealing the dictionary and the two-pass mode; off keeps one plain pass with no biasing.                                   | Off                            |
| **Advanced two-pass transcription** | Two engine passes with LLM-generated context biasing the second (roughly 2x cost; experimental).                                          | Off                            |
| **Second-pass length safeguard**    | Keep the biased second pass only when its text is at least this fraction of the first pass.                                               | 0.8                            |
| **Destination**                     | Insert into note / Save to file / Note and file / Save to file and link it in the note.                                                   | Insert into note               |
| **File format**                     | JSON / SubRip (.srt) / WebVTT (.vtt) / Plain text (.txt). Shown when destination is not note-only.                                        | JSON                           |
| **Note heading**                    | Heading inserted above the transcript (empty for none).                                                                                   | `## Transcript`                |
| **Include timestamps**              | Render timestamps on each line.                                                                                                           | On                             |
| **Timestamps as player links**      | Render each timestamp as a `#t=` player link.                                                                                             | On                             |
| **Include speakers**                | Render speaker labels (diarization-gated).                                                                                                | On                             |
| **Merge speaker turns**             | Merge consecutive same-speaker segments (diarization-gated).                                                                              | On                             |
| **Timestamp format**                | Template wrapping `{time}`.                                                                                                               | `{time}`                       |
| **Speaker format**                  | Template wrapping `{speaker}` (diarization-gated).                                                                                        | `**{speaker}**`                |
| **Line format**                     | Arrangement of `{timestamp} {speaker} {text}`.                                                                                            | `{timestamp} {speaker} {text}` |

Per-engine fields (base URL, key, model picker, upload chunk size) are documented in [Engines](#engines) above.

**Related docs:**

- [Recording](recording.md) - capture audio and auto-transcribe on save.
- [Multi-track recording](multi-track-recording.md) - why only the first file auto-transcribes.
- [Audio player](audio-player.md#timecode-links) - how timestamp player links work.
- [LLM post-processing](llm-post-processing.md) - clean up, summarize, or rewrite the transcript.
- [Settings reference](settings-reference.md) - every plugin setting in one place.
- Use-case guides for getting keys: [OpenAI](use-cases/openai-whisper-api-key.md) · [Groq](use-cases/groq-whisper-setup.md) · [Deepgram](use-cases/deepgram-api-key.md) · [Gemini](use-cases/gemini-api-key.md) · [Anthropic](use-cases/anthropic-api-key.md) · [Local whisper.cpp](use-cases/local-whisper-cpp.md) · [Transcribe after recording](use-cases/transcribe-after-recording.md) · [Meeting notes workflow](use-cases/meeting-notes-workflow.md).

---

## Troubleshooting

- **"Transcribe audio" is missing from the menu** - enable **Enable transcription** in settings first.
- **The Transcribe audio palette command does nothing** - it runs only when the active file is an audio file and transcription is enabled. Open the audio file (or its note) and try again.
- **Speaker labels never appear** - Deepgram, Gemini, Mistral Voxtral and AssemblyAI diarize, and so does the Whisper API once **Endpoint returns speaker labels** is on for a server that diarizes. Local whisper.cpp never does. With a diarizing engine, make sure **Speaker diarization** and **Include speakers** are on. Without diarization in effect, labels are stripped everywhere, including the JSON file.
- **Speaker names change partway through a Gemini transcript** - a recording longer than 10 minutes is transcribed in parts, and the speakers of each part are matched to the part before it on the 30 seconds the two share. When nobody speaks in that stretch there is nothing to match on, and the later part keeps its own labels. **Rename speakers** merges them, and **Deepgram** sends the whole file in one request.
- **"Could not insert the transcript into the note"** - the note could not be written to, typically because it was deleted or moved while the transcription was running. The transcript is saved as a sidecar file as a fallback; the notice shows its path. The view mode does not matter: a note in Reading view takes the transcript like one being edited.
- **A request times out** - raise **Request timeout** (up to 60 minutes) for slow connections or very large uploads, or split the file first.
- **A local whisper.cpp run is stopped before it finishes** - the process outlived **Local run timeout**. Raise it (up to 720 minutes) or point the engine at a smaller model; a large model on a slow CPU can take longer than the recording itself.
- **A part of a long recording is missing** - that part failed; a `> [!warning]` callout names the stretch and a notice explains the cause. Re-run the failed file, or check the engine's quota and key.
- **A large file uploaded to Whisper** - there is no "file too large" error. Whisper has a hard 25 MB limit, but files over it are resampled to 16 kHz mono and split into chunks automatically, so the run proceeds without an error. If a chunk still fails, lower **Upload chunk size**.
- **API errors (401/403/quota)** - verify the **API key** and **base URL** for the engine, and check the account's billing or starter credit. A key is only required while the **Base URL** points at the vendor's own host, so a `401` from an endpoint you pointed elsewhere means that endpoint wants a key after all. See the per-engine use-case guides for getting and checking keys, and the [Engines reference](settings-reference.md#transcription) for when the key field may be left empty.
- **A run pauses and says it is retrying** - the provider refused that request for now, with a rate limit or a fault of its own, and the part is sent again rather than lost. Each part is tried up to three times, honouring the pause the provider asks for through `Retry-After` and otherwise backing off from two seconds.

    A provider asking to wait longer than a minute is telling you to come back later, so the part is reported missing instead of freezing the run, and **Cancel** ends a pause at once. The refusal behind every pause is written to the developer console (**Ctrl+Shift+I**, or **Cmd+Option+I** on macOS) with the attempt it ended, so a run whose last attempt failed for another reason still shows what started the retries.

    Every retry sends the same audio as the first attempt: a recording that has to be converted for the engine is decoded once per run, and the converted audio is what each attempt and the advanced second pass upload.

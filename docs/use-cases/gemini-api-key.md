# Get a Google Gemini API key

Google Gemini is a multimodal model that transcribes audio directly. In Advanced Audio Recorder it is one of the six [transcription](../transcription.md) engines, and the **same key** also powers the [Gemini LLM post-processing](../llm-post-processing.md) provider - set it once and both features work. Gemini takes the whole recording in one piece (inline in the request up to 14 MB, uploaded through the File API up to 2 GB), supports speaker [diarization](../transcription-speakers.md#speakers-and-diarization), and Google's [AI Studio](https://aistudio.google.com/apikey) hands out a key with a free tier in a couple of clicks. This guide walks you from a blank settings tab to a working transcript.

- [Why Gemini](#why-gemini)
- [Step 1: Create the API key in Google AI Studio](#step-1-create-the-api-key-in-google-ai-studio)
- [Step 2: Configure Gemini for transcription](#step-2-configure-gemini-for-transcription)
- [How Gemini handles your audio](#how-gemini-handles-your-audio)
- [Reuse the same key for LLM post-processing](#reuse-the-same-key-for-llm-post-processing)
- [Verify it works](#verify-it-works)
- [Troubleshooting](#troubleshooting)
- [Related guides](#related-guides)

## Why Gemini

Gemini reads the audio itself rather than running a dedicated speech model, which makes it a strong all-rounder for the plugin:

- **Whole-file requests.** Audio up to **14 MB**, which covers a quick note and about seven minutes of decoded WAV, travels inline in the transcription request itself, with no upload. Larger recordings up to **2 GB** are uploaded in one piece through Google's File API. Either way speaker numbering stays consistent across the file (subject to the splitting rule below).
- **Speaker diarization.** Gemini can label distinct speakers (`Speaker 1`, `Speaker 2`, and real names when clearly stated) - useful for meetings and interviews. Diarization is off by default and is only available on Gemini, Deepgram, Mistral Voxtral, and AssemblyAI.
- **Free tier.** Google AI Studio includes a free quota to get started; heavier use moves to paid billing.
- **One key, two features.** The same Gemini key transcribes audio **and** drives Gemini-based [LLM post-processing](../llm-post-processing.md) (clean up, summarize, translate, or a custom instruction).
- **Sensible default model.** The plugin ships with **`gemini-helium`** selected - the everyday model of the current generation, fast and cheap enough for transcription, with `gemini-4-neon` and `gemini-4-carbon` available for difficult audio.

| Property                | Value                                                              |
| ----------------------- | ------------------------------------------------------------------ |
| Engine name in settings | **Google Gemini**                                                  |
| Default base URL        | `https://generativelanguage.googleapis.com`                        |
| Default model           | `gemini-helium`                                                    |
| Max file size           | 2 GB (inline up to 14 MB, larger uploaded whole via the File API)  |
| Diarization             | Supported (off by default)                                         |
| Word-level timestamps   | Not available - Gemini returns segment-level timing only           |
| Cost                    | Free tier in AI Studio, then paid                                  |
| Reused for              | Gemini [LLM post-processing](../llm-post-processing.md) (same key) |

![The Google Gemini engine page under Engines, with the Base URL, Google Gemini API key keychain picker, Model and Max output tokens rows](../images/settings-llm-gemini-provider.png)

---

## Step 1: Create the API key in Google AI Studio

1. Open **[Google AI Studio > API keys](https://aistudio.google.com/apikey)** in your browser.
2. Sign in with your Google account if prompted.
3. Click **Create API key** (you may be asked to pick or create a Google Cloud project - the default is fine for getting started).
4. When the key appears, click **Copy**. The key is a long string; treat it like a password.
5. Keep the AI Studio tab open until you have pasted the key into Obsidian - for security, Google may not show the full key again later.

> Your free-tier usage and any billing live in Google AI Studio / Google Cloud. If a request is rejected for quota, check your usage there.

---

## Step 2: Configure Gemini for transcription

In Obsidian, open **Settings > Advanced Audio Recorder** and scroll to the **Transcription** section.

1. Turn on **Enable transcription**. The transcription controls appear below it.
2. Set **Transcription engine** to **Google Gemini**.
3. Open **Engines** and then the **Google Gemini** page, where the service itself is configured.
4. In **Base URL**, leave the default `https://generativelanguage.googleapis.com` unless you have a specific reason to change it.
5. On the **Google Gemini API key** row, click **Link...**. In Obsidian's secret picker choose **Add secret...** (it opens straight away while the keychain is empty), enter an ID such as `gemini-api-key`, paste your key as the secret, and save. The key is kept in Obsidian's keychain on this device; the plugin stores only the ID.
6. Under **Model**, pick `gemini-helium` (default) or `gemini-4-carbon` for harder audio. Open the **Model catalogue** entry below it to add any other model id with the **+** button beside the filter, to drop one with the **×** button on its row, or follow the **Gemini model list** link at the end of the **Model** row's description to browse the [model catalogue](https://ai.google.dev/gemini-api/docs/models).
7. (Optional) Back under **Transcription**, set **Language** to `auto` (default) or an ISO code such as `en`, `ru`, or `es`. Gemini transcribes each segment in the language actually spoken regardless, but a hint can help.
8. (Optional) Turn on **Speaker diarization** to label speakers. This toggle is enabled for Gemini, Deepgram, Mistral Voxtral, and AssemblyAI, and for a Whisper API endpoint declared as diarizing.
9. (Optional) Turn on **Transcribe after recording** to transcribe every new recording automatically.

![The Model catalogue page of the Google Gemini engine: the Filter models box with the add button beside it, above the six seeded model ids, each with a delete button, and In use under gemini-4-hydrogen](../images/settings-gemini-model-picker.png)

The table below summarizes the fields you set:

| Field                     | What to enter                                            | Where                   |
| ------------------------- | -------------------------------------------------------- | ----------------------- |
| **Transcription engine**  | Google Gemini                                            | Transcription           |
| **Base URL**              | `https://generativelanguage.googleapis.com` (default)    | Engines > Google Gemini |
| **Google Gemini API key** | The key you copied from AI Studio                        | Engines > Google Gemini |
| **Model**                 | `gemini-helium` (default) or `gemini-4-carbon`           | Engines > Google Gemini |
| **Language**              | `auto` (default), or an ISO code like `en` / `ru` / `es` | Transcription           |
| **Speaker diarization**   | On for meetings and interviews, off for a single speaker | Transcription           |

For the shared output settings (destination, file format, in-note formatting, timestamps, speaker formatting), see the [transcription guide](../transcription.md#output-where-the-transcript-goes).

---

## How Gemini handles your audio

A few behaviors are specific to Gemini and worth knowing before you transcribe a long meeting:

- **A recording goes as it is.** The plugin uploads `webm`, `mp4`, `m4a`, `wav`, `mp3`, `aac`, `ogg`, `flac` and `aiff` in the container they were recorded in, which covers the `webm` it records by default. Any other container is decoded to **16 kHz mono WAV** first, and so is a long recording whose length the plugin cannot read. This is automatic.
- **A long recording is uploaded once and asked for in parts.** A recording longer than **10 minutes** is uploaded a single time, and Gemini cuts each ten-minute part out of that upload itself. Up to four parts are transcribed at the same time, then stitched back onto one timeline, so an hour-long meeting takes about as long as two of its parts. This keeps a long job from outrunning the request timeout or hitting the model's output-token limit.
- **Speakers are matched across parts.** Gemini numbers speakers per request, so each part after the first is sent with the last 30 seconds of the part before it, and the plugin gives the speakers of the later part the names they had in the earlier one. The same shared stretch shows when a part's timecodes have drifted late, and that part is moved back on time. When nobody speaks in that shared stretch, the later part keeps its own labels. For numbering that never depends on a match, consider [Deepgram](deepgram-api-key.md), which sends the whole file in one request.
- **Pick a model of the current generation.** `gemini-helium` is the default. Its predecessor at the same price, `gemini-4-hydrogen`, transcribed a 24-minute two-language lesson correctly in about a minute. `gemini-3.5-flash-lite` is cheaper, but on the same lesson it started repeating one word until the answer was cut off, so it is a poor choice for long or mixed-language recordings.
- **Request timeout.** Each request honors the **Request timeout** setting (default 10 minutes, range 1-60). A whole, healthy upload scales its timeout with size; a genuinely hung request is aborted and reported.
- **No word-level timestamps.** Gemini returns timed segments and nothing finer, so the **Word-level timestamps** switch is shown disabled for this engine and the JSON file output carries segment times and no words.

---

## Reuse the same key for LLM post-processing

Gemini is also one of the five [LLM post-processing](../llm-post-processing.md) engines, alongside OpenAI, Anthropic, Mistral, and DeepSeek. Because one Gemini page serves both jobs, the key you entered for transcription is the key post-processing reads, and you do not need a second one.

To enable it:

1. In the **Transcription** section, open the **LLM post-processing** subsection.
2. Turn on **LLM post-processing**.
3. Pick a **Post-processing task**: Clean up (default), Summarize, Translate, or Custom.
4. Set its **Post-processing engine** to **Google Gemini**, which settles only which service does the work.
5. Open **Engines** and then **Google Gemini** to confirm the **Base URL** reads `https://generativelanguage.googleapis.com`, pick a **Model** (default `gemini-helium`), and adjust **Max output tokens** if needed (default 4096, range 512-200000, with the model's own maximum as the real limit). One catalogue serves transcription and prompts alike, because Gemini answers both with the same family of ids.

![Google Gemini engine settings with the base URL, API key keychain picker, model and max output tokens rows](../images/settings-llm-gemini-provider.png)

See the [LLM post-processing guide](../llm-post-processing.md) for the full set of tasks, prompts, and provider options.

---

## Verify it works

1. Open a note and record a short clip, or open an existing audio file in your vault.
2. Make sure Gemini is the selected engine and its key is linked.
3. With an audio file active, run **Transcribe audio** from the command palette (this command appears only when transcription is enabled and the active file is audio).
4. Watch the progress dialog. When it finishes, the transcript is inserted into the note and/or written to a sidecar file, depending on your **Transcript output** settings.

If a transcript appears with speaker labels (when diarization is on) and clickable timecodes, Gemini is working.

---

## Troubleshooting

| Symptom                                                   | Likely cause and fix                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API key not valid` / `permission denied` / `401` / `403` | The key is wrong, truncated, or restricted. Recopy it from [AI Studio](https://aistudio.google.com/apikey) into the secret linked on **Google Gemini API key** (edit it on **Settings > Keychain**), with no spaces.                                                                                          |
| `429` / quota or rate-limit error                         | You hit the free-tier or project quota. Wait, or enable billing in Google AI Studio / Google Cloud. Try `gemini-3.5-flash-lite` (cheaper) if you were using `gemini-4-carbon`.                                                                                                                                |
| `404` / model not found                                   | The model id is unknown to your account. Pick `gemini-helium` or another id from the [model catalogue](https://ai.google.dev/gemini-api/docs/models).                                                                                                                                                         |
| Speaker names change partway through a long file          | Parts are matched on the 30 seconds they share, and a stretch nobody speaks in leaves nothing to match on. Merge the labels with **Rename speakers**, or use [Deepgram](deepgram-api-key.md).                                                                                                                 |
| Request times out on a long recording                     | Raise **Request timeout** (up to 60 minutes), or split the recording first. See [Splitting recordings](../splitting.md).                                                                                                                                                                                      |
| Transcript is empty or truncated                          | The response hit the model's output-token limit. The plugin retries an overrunning part automatically in smaller halves (down to one-minute segments; each retry is a normal billed request), so a persisting error means even that failed. Choose a model with a larger output limit or split the recording. |
| Connection or network errors                              | Gemini is a cloud engine and needs internet. For fully offline transcription, use [local whisper.cpp](local-whisper-cpp.md).                                                                                                                                                                                  |

> **Key privacy.** Your Gemini API key is kept in Obsidian's keychain (**Settings > Keychain**) on this device, not in the plugin's `data.json`, and is never written to diagnostics. The keychain does not sync, so on another device link the key once more under the same ID. If you need everything to stay offline, use the [local whisper.cpp engine](local-whisper-cpp.md) instead.

---

## Related guides

- [Transcription](../transcription.md) - engines, diarization, output formats, and destinations.
- [LLM post-processing](../llm-post-processing.md) - clean up, summarize, or apply a custom instruction with Gemini, OpenAI, Anthropic, Mistral, or DeepSeek.
- [Deepgram API key](deepgram-api-key.md) - whole-file diarization with consistent speaker numbering on long files.
- [Anthropic / Claude API key](anthropic-api-key.md) - for Claude-based LLM post-processing.
- [Local whisper.cpp (offline)](local-whisper-cpp.md) - private, offline transcription with no API key.
- [Settings reference](../settings-reference.md) - every setting, its options, and its default.

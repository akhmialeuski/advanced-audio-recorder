# Get an OpenAI API key for the Whisper API

The **Whisper API (OpenAI-compatible)** engine sends your recordings to OpenAI's hosted speech-to-text service and writes the transcript back into your vault. To use it you need an OpenAI **API key** and an account with billing enabled. This guide walks you through creating the key, turning on billing, pasting the key into the plugin, and running your first transcription. For a free-tier alternative that uses the very same engine, see [Groq (free Whisper)](groq-whisper-setup.md).

> **OpenAI shuts down `whisper-1` and its speech translation endpoint on February 26, 2027.** Its newer models return no segment timestamps, so this engine cannot use them. For a new setup choose [Deepgram](deepgram-api-key.md), the default engine, or keep Whisper on [Groq](groq-whisper-setup.md) or your own server. See [Models that shut down](../transcription.md#models-that-shut-down).

- [What you need it for](#what-you-need-it-for)
- [Step 1: Create an OpenAI account](#step-1-create-an-openai-account)
- [Step 2: Create a secret API key](#step-2-create-a-secret-api-key)
- [Step 3: Set up billing](#step-3-set-up-billing)
- [Step 4: Configure the plugin](#step-4-configure-the-plugin)
- [Step 5: Verify with a test recording](#step-5-verify-with-a-test-recording)
- [Settings reference](#settings-reference)
- [Limits and behavior](#limits-and-behavior)
- [Troubleshooting](#troubleshooting)
- [See also](#see-also)

## What you need it for

The plugin's **Whisper API** engine is the OpenAI-compatible speech-to-text path. With an OpenAI key it talks to OpenAI's hosted Whisper model and returns timed text. The same engine also works with other OpenAI-compatible hosts (such as Groq) by changing the base URL - but this guide covers the OpenAI path.

| Item                     | Value                                               |
| ------------------------ | --------------------------------------------------- |
| **Transcription engine** | `Whisper API (OpenAI-compatible)`                   |
| **Default base URL**     | `https://api.openai.com/v1`                         |
| **Default model**        | `whisper-1`                                         |
| **Diarization**          | Not supported (no speaker labels)                   |
| **Per-request cap**      | 25 MB (larger files are resampled and auto-chunked) |
| **Cost**                 | Paid, billed per minute of audio                    |

Whisper API suits single-speaker transcription - voice notes, dictation, and lectures. It does **not** label who is speaking, so if you need that, use the [Deepgram](deepgram-api-key.md), [Gemini](gemini-api-key.md), [Mistral Voxtral](mistral-api-key.md), or [AssemblyAI](assemblyai-api-key.md) engines instead, which support [speaker diarization](../transcription-speakers.md#speakers-and-diarization).

---

## Step 1: Create an OpenAI account

1. Go to the OpenAI platform at <https://platform.openai.com/>.
2. Sign up with an email address or a Google/Microsoft/Apple account, or sign in if you already have one.
3. Verify your email and phone number if OpenAI asks you to.

You only need to do this once per OpenAI account.

## Step 2: Create a secret API key

1. Open the API keys page at <https://platform.openai.com/api-keys>.
2. Click **Create new secret key**.
3. (Optional) Give the key a name like `Obsidian Advanced Audio Recorder` so you can recognize it later.
4. Click **Create secret key**.
5. **Copy the key now.** OpenAI shows the full secret value **only once**. If you close the dialog without copying it, you cannot retrieve it later - you must delete the key and create a new one. The key starts with `sk-`.
6. Paste it somewhere safe for a moment (you will move it into the plugin in [Step 4](#step-4-configure-the-plugin)).

> **Keep the key secret.** Anyone with this key can spend against your account. Never paste it into a note, a screenshot, or a shared file. The plugin keeps it in Obsidian's keychain on your device - see [Limits and behavior](#limits-and-behavior).

## Step 3: Set up billing

Whisper transcription on OpenAI is a **paid** service, billed roughly per minute of audio. A brand-new account usually needs a payment method and some prepaid credit before any request will succeed.

1. Open the billing page at <https://platform.openai.com/settings/organization/billing>.
2. Add a payment method.
3. Add credit (or enable auto-recharge) so requests are not rejected for an empty balance.
4. (Optional) Set a monthly usage limit so you cannot be billed past a cap you choose.

Without a positive balance, the plugin's transcription requests fail with a quota or billing error - see [Troubleshooting](#troubleshooting).

## Step 4: Configure the plugin

Open **Settings > Advanced Audio Recorder** and scroll to the **Transcription** section.

1. Turn on **Enable transcription**. The transcription controls appear.
2. In the **Transcription engine** dropdown, choose **Whisper API (OpenAI-compatible)**.
3. Open **Engines** and then the **Whisper API (OpenAI-compatible)** page, where the service itself is configured.
4. Leave **Base URL** as `https://api.openai.com/v1` (the default).
5. On the **OpenAI API key** row, click **Link...**. In Obsidian's secret picker choose **Add secret...** (it opens straight away while the keychain is empty), enter an ID such as `openai-api-key`, paste your key as the secret, and save. The key is kept in Obsidian's keychain on this device; the plugin stores only the ID. The same row is read by the OpenAI post-processing engine, so the key is linked once.
6. In the **Model** dropdown, select **`whisper-1`** (the default). A **Shutdown notice** row under it gives the date OpenAI ends the model. The **Model catalogue** entry below it is where a model id is added or deleted.
7. Back under **Transcription**, set **Language** to `auto` to auto-detect, or to an ISO code (for example `en`, `ru`, `es`).
8. (Optional) Choose where the transcript goes under **Transcript output > Destination**. The default is **Insert into note**.

![The Whisper API engine page under Engines, with the Base URL, the OpenAI API key keychain picker, the Endpoint returns speaker labels toggle turned off, Model, Shutdown notice, Model catalogue and Upload chunk size rows](../images/settings-engine-whisper-api.png)

> **Speaker diarization** stays greyed out and off for the Whisper API engine - OpenAI's Whisper does not return speaker labels. The speaker-related output controls (Include speakers, Merge speaker turns, Speaker format) are disabled to match.

## Step 5: Verify with a test recording

1. Click the **microphone icon** in the left ribbon (or run **Start/stop recording** from the command palette) and say a sentence or two.
2. Click the ribbon icon again to stop and save. An audio embed link is inserted into the active note.
3. Open the audio file so it is the **active file** (click its name in the embed, or its File Explorer entry), then run **Transcribe audio** from the command palette - or simply right-click the recording (or its embed/player) and choose **Transcribe audio**, which works regardless of which file is active. (Opening the note that embeds the audio leaves the _note_ active, so the palette command stays hidden.)
4. A progress dialog opens with a progress bar, an elapsed timer, **Cancel**, and **Minimize** (which sends the job to the status bar so you can keep working - click the status bar to reopen it). Closing the dialog cancels the job.
5. When it finishes, the transcript is written to the destination you chose. Read it back to confirm it matches what you said.

If the test works, your key, billing, and model are all correct.

---

## Settings reference

The fields the Whisper API engine adds, some under **Settings > Transcription** and the rest on its own page under **Transcription > Engines** (defaults match the plugin):

| Setting                         | What it does                                                                                               | Where                 | Default                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------- |
| **Transcription engine**        | Selects the transcription engine. Choose `Whisper API (OpenAI-compatible)`.                                | Transcription         | Deepgram (new installs)     |
| **Language**                    | ISO code (e.g. `en`, `ru`, `es`) or `auto` to detect.                                                      | Transcription         | `auto`                      |
| **Speaker diarization**         | Speaker labels. Disabled and greyed out for Whisper API.                                                   | Transcription         | Off (unavailable)           |
| **Translate speech to English** | Writes the recording down in English whatever was spoken. Whisper API is the only engine that offers it.   | Transcription         | Off                         |
| **Word-level timestamps**       | Per-word timing, recorded in JSON file output only. Whisper API is the only engine that reads the request. | Transcription         | Off                         |
| **Request timeout**             | Minutes before a single request is aborted and reported as failed. Range 1-60.                             | Transcription         | 10 minutes                  |
| **Base URL**                    | OpenAI-compatible endpoint base, shared with the OpenAI engine.                                            | Engines > Whisper API | `https://api.openai.com/v1` |
| **OpenAI API key**              | The keychain secret holding your key. Only its ID is stored in `data.json`.                                | Engines > Whisper API | empty                       |
| **Model**                       | The model id to request. Must support `verbose_json` with timestamps.                                      | Engines > Whisper API | `whisper-1`                 |
| **Model catalogue**             | The saved model ids the dropdown above offers, where one is added or removed.                              | Engines > Whisper API | 3 saved                     |
| **Upload chunk size**           | Megabytes per WAV chunk when a file is too large to send whole. Range 1-24 (API limit is 25 MB).           | Engines > Whisper API | 24 MB                       |

The **Whisper API models** link at the end of the **Model** row's description points to OpenAI's speech-to-text guide: <https://developers.openai.com/api/docs/guides/speech-to-text>. For the full list of every transcription setting and its options, see the [Settings reference](../settings-reference.md) and the [Transcription guide](../transcription.md).

## Limits and behavior

- **25 MB hard per-request limit.** OpenAI rejects any single request larger than 25 MB. Files at or under 25 MB are uploaded in their original container, untouched. Larger recordings are automatically resampled to 16 kHz mono and split into upload-sized WAV chunks, transcribed separately, and stitched back onto one timeline - you do not need to split anything by hand. The **Upload chunk size** setting controls how big each chunk is (default 24 MB, to stay safely under the 25 MB limit).
- **No diarization.** The Whisper API does not return speaker labels, so the engine produces a single, unlabeled transcript. See [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization).
- **Speech translation.** The endpoint carries a second operation that writes the recording down in **English** whatever was spoken, and **Translate speech to English** turns it on. This is the only engine that offers it. The **Language** hint and **Word-level timestamps** are dropped from a translating request, because that operation takes neither, so a translated transcript carries per-segment timings only. OpenAI ends this operation on February 26, 2027. To translate into any other language, or after that date, use the [translation task](../llm-post-processing.md) of LLM post-processing on the finished transcript instead.
- **Dictionary terms travel in the prompt.** A [dictionary profile](../transcription-dictionary.md#biasing-recognition-toward-your-own-terms) applied to a run is sent as the OpenAI `prompt` field, which holds only about 224 tokens, so a long glossary is trimmed to the terms that fit and a notice says so.
- **Model requirements.** The model you pick must support `verbose_json` output with segment timestamps. `whisper-1` does; OpenAI's newer `gpt-4o-transcribe` models do **not**, so they are not offered and will not work here.
- **Compatible hosts.** Because this engine is OpenAI-compatible, you can point it at another host (such as Groq) by changing the base URL, key, and model. See [Groq (free Whisper)](groq-whisper-setup.md).
- **Where your key lives.** The key is kept in Obsidian's keychain (**Settings > Keychain**) on this device, not in the plugin's `data.json`, and is never written to diagnostics. The keychain does not sync, so on another device link the key once more under the same ID. If you want a fully offline path with no key at all, use [local whisper.cpp](local-whisper-cpp.md).

## Troubleshooting

| Symptom                                          | Likely cause and fix                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **401 / invalid key**                            | The key is wrong, truncated, revoked, or pasted with extra spaces. Re-copy it from <https://platform.openai.com/api-keys> or create a new one.                                                                                                                                                                                 |
| **Quota / insufficient balance / billing error** | No credit on the account. Add a payment method and credit at <https://platform.openai.com/settings/organization/billing>.                                                                                                                                                                                                      |
| **File too large / 413**                         | A single chunk exceeded 25 MB. Lower **Upload chunk size** below its default of 24 MB, since the plugin already auto-chunks over the limit.                                                                                                                                                                                    |
| **Request timed out**                            | The network stalled or the file is very long. Raise **Request timeout** (up to 60 minutes) and check your connection.                                                                                                                                                                                                          |
| **Wrong language detected**                      | Set **Language** to the explicit ISO code instead of `auto`.                                                                                                                                                                                                                                                                   |
| **No speaker labels**                            | Expected - Whisper API has no diarization. Switch to [Deepgram](deepgram-api-key.md), [Gemini](gemini-api-key.md), [Voxtral](mistral-api-key.md), or [AssemblyAI](assemblyai-api-key.md) for speakers.                                                                                                                         |
| **"Model not found" or empty result**            | The model id is wrong or unsupported, or it is after February 26, 2027 and OpenAI has shut `whisper-1` down. Before that date reselect `whisper-1`. After it, choose another engine such as [Deepgram](deepgram-api-key.md), or point **Base URL** at a host that still serves Whisper, such as [Groq](groq-whisper-setup.md). |

For broader diagnostics, see the [Troubleshooting guide](../troubleshooting.md).

## See also

- [Transcription](../transcription.md) - engines, diarization, output formats, and destinations.
- [Groq (free Whisper)](groq-whisper-setup.md) - the same engine on a free-tier, OpenAI-compatible host.
- [Deepgram](deepgram-api-key.md) and [Gemini](gemini-api-key.md) - engines that support speaker diarization.
- [Local whisper.cpp (offline)](local-whisper-cpp.md) - transcribe with no API key and no network.
- [LLM post-processing](../llm-post-processing.md) - clean up or summarize the transcript with an LLM.
- [Settings reference](../settings-reference.md) - every setting and its default.

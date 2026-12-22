# Get an Anthropic (Claude) API key for LLM post-processing

Anthropic (Claude) is one of the five **LLM post-processing** providers. After a transcript is produced, the plugin can send it to a Claude model to **clean it up**, **summarize** it, **translate** it, or run a **custom instruction**. Claude is not a transcription engine - it never turns audio into text. It only rewrites, translates, or summarizes text that one of the transcription engines already produced. This guide walks you through creating an Anthropic account, generating an API key, and wiring it into the plugin.

Unlike the OpenAI, Gemini, and Mistral pages - which are shared with the matching transcription engines - Anthropic has **a page and a key of its own**. You enter the Anthropic key separately, and you can use Claude for post-processing no matter which engine produced the transcript (Whisper API, Deepgram, Gemini, Mistral Voxtral, AssemblyAI, or local `whisper.cpp`).

- [What it is for](#what-it-is-for)
- [Before you start](#before-you-start)
- [Step 1: Create an Anthropic account](#step-1-create-an-anthropic-account)
- [Step 2: Set up billing and credits](#step-2-set-up-billing-and-credits)
- [Step 3: Create an API key](#step-3-create-an-api-key)
- [Step 4: Configure the plugin](#step-4-configure-the-plugin)
- [Choosing a model](#choosing-a-model)
- [Choosing a task](#choosing-a-task)
- [Step 5: Verify on a sample transcript](#step-5-verify-on-a-sample-transcript)
- [Settings summary](#settings-summary)
- [Troubleshooting](#troubleshooting)
- [Related pages](#related-pages)

## What it is for

LLM post-processing is an optional, second pass that runs **after** transcription. When you enable it and pick **Anthropic (Claude)** as the provider, the finished transcript is sent to a Claude model with one of four instructions:

- **Clean up** - fix punctuation, capitalization, and obvious speech-to-text errors, add paragraph breaks, and remove filler, while preserving the exact wording, speaker labels, and timestamps.
- **Summarize** - condense the transcript into key points and action items as Markdown bullet lists.
- **Translate** - write the transcript in the language named in **Translate into**, one line per spoken segment, keeping the original beside it.
- **Custom** - send your own verbatim instruction (e.g. "rewrite as meeting notes").

The default Claude model is **`claude-opus-5-6`**. Requests use Anthropic's Messages API at `https://api.anthropic.com/v1`. Every request asks Claude for the lowest reasoning effort, because cleanup, summaries and chapter titles gain nothing from reasoning while it spends the same output budget the answer needs; a model that does not take the effort control, or that refuses the fixed temperature the context agents send, has that field dropped after its first refusal and the request is sent again without it.

> Anthropic charges per token. The plugin makes one request per transcript (long transcripts may be split into several requests), so cost depends on the length of your recordings and how often you transcribe. Start with a small credit and watch your usage.

## Before you start

| Requirement               | Detail                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------- |
| **Transcription enabled** | LLM post-processing lives inside the **Transcription** section and only runs after one. |
| **A working engine**      | Any engine produces the transcript Claude then processes (cloud or offline).            |
| **An Anthropic account**  | Free to create; you add billing or credits to make API calls.                           |
| **Anthropic API credit**  | Pay-as-you-go. The API is billed separately from a Claude.ai chat subscription.         |
| **Internet connection**   | Claude is a cloud API. Only the transcript text is sent - never your audio.             |

> A Claude.ai chat subscription (Pro/Max) does **not** include API access. API usage is billed separately through the Anthropic Console. You need API credit even if you already pay for the chat app.

## Step 1: Create an Anthropic account

1. Open the Anthropic Console at **`https://console.anthropic.com`**.
2. Sign up with an email address or a Google account, and verify your email.
3. Complete any organization setup prompts (you can use the personal default).

## Step 2: Set up billing and credits

The API requires prepaid credit or a billing method before it will answer requests.

1. In the Console, open **Settings > Billing** (or **Plans & Billing**).
2. Add a payment method and purchase credit, or enable pay-as-you-go.
3. Confirm a positive balance is shown.

> If you skip this step, the plugin's requests fail with a credit/balance error. See [Troubleshooting](#troubleshooting).

## Step 3: Create an API key

1. Go to **`https://console.anthropic.com/settings/keys`** (Console > **Settings > API Keys**).
2. Click **Create Key**, give it a recognizable name (e.g. `obsidian-aar`), and create it.
3. **Copy the key now.** Anthropic shows the full key only once. Keys typically start with `sk-ant-`.
4. Store it somewhere safe. If you lose it, delete it and create a new one.

> Treat the key like a password. Anyone who has it can spend your credit. Never paste it into a note, commit it to a repository, or share it. The plugin keeps it in Obsidian's keychain on this device (see [Settings summary](#settings-summary)).

## Step 4: Configure the plugin

1. Open **Settings > Advanced Audio Recorder > Transcription**.
2. Turn on **Enable transcription** if it is off, and confirm an engine is configured.
3. Scroll to the **LLM post-processing** subsection and turn on **LLM post-processing**.
4. Set its **Post-processing engine** to **Anthropic (Claude)**.
5. Open **Engines** and then the **Anthropic (Claude)** page, where everything about the service itself lives.
6. Confirm the **Base URL** reads `https://api.anthropic.com/v1`; only change it if you front Anthropic with a proxy, and the value you type stays put whichever job later calls the engine.
7. On the **Anthropic API key** row, click **Link...**. In Obsidian's secret picker choose **Add secret...** (it opens straight away while the keychain is empty), enter an ID such as `anthropic-api-key`, paste your key as the secret, and save. The key is kept in Obsidian's keychain on this device; the plugin stores only the ID. This is Anthropic's **own** row - it is not shared with any transcription key.
8. Pick a **Model** (see [Choosing a model](#choosing-a-model)).
9. Optionally adjust **Max output tokens** (default `4096`, range `512`-`200000`), which bounds every job that calls this engine. The field guards against a typo rather than stating any limit of Anthropic's: how long a reply may be is the model's own maximum, it differs between models, and a budget above it is refused by the service, which names the maximum it accepts.
10. Back in **LLM post-processing**, pick a **Post-processing task** and review its prompt (see [Choosing a task](#choosing-a-task)).

> **Shared vs. own keys.** The OpenAI account is read by both the Whisper API engine and the OpenAI engine, the Mistral account by both the Voxtral and Mistral engines, and the Gemini account by the one Gemini engine that transcribes and writes alike. **Anthropic does not share** - it has a page and a key of its own, because there is no Anthropic transcription engine to borrow a key from. See [Shared API keys](../llm-post-processing.md#shared-api-keys).

## Choosing a model

The **Model** row on the Anthropic page is a dropdown over the saved ids, seeded with the current Claude family, and the **Model catalogue** entry below it is where the list is edited: the add button takes a newer id and the button on a row drops one. The link at the end of the **Model** row's description opens Anthropic's own model list.

| Model               | Notes                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------- |
| `claude-opus-5-6`   | **Default.** The recommended flagship; best for nuanced cleanup and quality summaries.  |
| `claude-sonnet-5-6` | Balanced quality and cost at half the Opus price; a strong everyday choice for cleanup. |
| `claude-haiku-5-5`  | Fastest and cheapest; good for short transcripts and bulk processing.                   |
| `claude-fable-5-2`  | The most capable current model, priced above Opus, for the hardest material.            |

- **Catalogue:** the authoritative, current Claude model list is at `https://platform.claude.com/docs/en/about-claude/models/overview`.
- Claude Opus 5.6 and Fable 5.2 require 30-day data retention. An organization with zero data retention can add `claude-opus-5-5` to the catalogue and use it instead.
- Model ids change over time. If a seeded id is retired, add the new one exactly as Anthropic publishes it.

## Choosing a task

The **Post-processing task** dropdown selects what Claude does with the transcript. Each task has its own catalogue of named prompt profiles, and the one in use supplies the prompt.

| Task          | What Claude does                                                                           | Prompt behavior                                                                 |
| ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **Clean up**  | Fixes punctuation/capitalization, adds paragraphs, removes filler; keeps wording.          | Ships with a default prompt; the transcript language is appended automatically. |
| **Summarize** | Condenses the transcript into key points and action items as bullet lists.                 | Ships with a default prompt; the transcript language is appended automatically. |
| **Translate** | Rewrites the transcript in the language named in **Translate into**, keeping the original. | Ships with a default prompt, and the target language is appended automatically. |
| **Custom**    | Follows your own instruction verbatim.                                                     | Sent exactly as written - no language clause is added, so you control language. |

- The cleanup and summary profiles are editable and ship with a **Default** profile. Translation ships none and uses the built-in prompt until you add one. The plugin appends the transcript's language to the first two automatically, so the result stays in the source language, and the target language to the third.
- The custom instruction is sent **verbatim** - include any language, tone, or formatting directives yourself.

For a deeper explanation of the tasks and prompts, see [LLM post-processing](../llm-post-processing.md).

## Step 5: Verify on a sample transcript

1. Make sure transcription and LLM post-processing are both enabled and Anthropic is configured.
2. Pick a **short** audio file (a 30-60 second voice note keeps cost and time low).
3. Open it, then run **Transcribe audio** from the command palette - or right-click the file in the **File Explorer** and choose the transcription action.
4. Watch the progress dialog. Transcription runs first; the final band of the progress bar is the LLM post-processing pass.
5. When it finishes, open the resulting note/transcript and confirm Claude cleaned up or summarized the text as expected.

> If the result looks truncated or empty, raise **Max output tokens** and try again - Claude's reply is capped by that value. See [Troubleshooting](#troubleshooting).

## Settings summary

| Setting                     | Value for Anthropic                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| **Enable transcription**    | On (post-processing runs inside transcription)                                              |
| **LLM post-processing**     | On                                                                                          |
| **Post-processing engine**  | `Anthropic (Claude)`                                                                        |
| **Base URL** (Engines page) | `https://api.anthropic.com/v1` (shipped default)                                            |
| **Anthropic API key**       | Your `sk-ant-…` key (Anthropic's own field; not shared)                                     |
| **Model**                   | `claude-opus-5-6` (default) / `claude-sonnet-5-6` / `claude-haiku-5-5` / `claude-fable-5-2` |
| **Post-processing task**    | `Clean up` (default) / `Summarize` / `Translate` / `Custom`                                 |
| **Max output tokens**       | `4096` default; range `512`-`200000`                                                        |

> **Where the key is stored.** The key lives in Obsidian's keychain (**Settings > Keychain**) on this device, not in the plugin's `data.json`, and it is never written into the **System info** diagnostics report. The keychain does not sync, so on another device link the key once more under the same ID. Only the transcript **text** is sent to Anthropic - your audio never leaves your machine for the LLM step.

## Troubleshooting

| Symptom                                         | Likely cause and fix                                                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `401` / authentication / invalid key            | The key is wrong, has a stray space, or was revoked. Re-copy it from the Console and paste it cleanly.                                 |
| Credit / balance / "insufficient credits" error | No API credit. Add billing at `https://console.anthropic.com/settings/billing` (Console > **Settings > Billing**) and purchase credit. |
| `404` / model not found                         | The model id is retired or misspelled. Open the catalogue and add the exact current id.                                                |
| Result is cut off or empty                      | The reply hit **Max output tokens**. Raise it, shorten the input, or pick a model with a larger limit.                                 |
| `429` / rate limit                              | Too many requests too quickly, or a low tier. Wait and retry, or raise your account's rate limits in the Console.                      |
| Request times out                               | LLM requests are bounded by an internal timeout. Shorten the transcript, lower **Max output tokens**, or retry.                        |
| The LLM step never runs                         | **LLM post-processing** is off, or transcription itself failed first. Confirm both are enabled and the engine works.                   |
| Output is in the wrong language (Custom task)   | The custom instruction is sent verbatim with no language clause. State the desired language in your instruction.                       |
| Paid for Claude.ai but still get a credit error | A chat subscription does not include API access. Add API credit separately in the Console.                                             |

If transcription itself fails before Claude runs, fix that first - see the engine guides and [Transcription](../transcription.md#troubleshooting).

## Related pages

- [LLM post-processing](../llm-post-processing.md) - the full reference for tasks, prompts, providers, shared keys, base URLs, and token limits.
- [Transcription](../transcription.md) - engines, [diarization](../transcription-speakers.md#speakers-and-diarization), output formats, and destinations.
- [Use cases & how-tos](index.md) - all the API-key and setup guides in one place.
- [OpenAI / Whisper API key](openai-whisper-api-key.md), [Google Gemini key](gemini-api-key.md), and [Mistral key](mistral-api-key.md) - the three accounts whose keys are **shared** with transcription, unlike Anthropic.
- [Settings reference](../settings-reference.md) - every setting, option, and default in one table.

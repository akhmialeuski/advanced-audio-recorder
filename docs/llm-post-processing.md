# LLM post-processing

**LLM post-processing** passes a finished transcript through a large language model before it is written: **clean up** the raw machine text, **summarize** it into key points and action items, **translate** it, apply your own **custom** instruction, or **structure** the note with a [note template](note-templates.md). It runs only as part of a [transcription](transcription.md), after the engine produces the transcript and before the output is saved.

- [When it runs](#when-it-runs)
- [Enabling it](#enabling-it)
- [The five tasks](#the-five-tasks)
- [Prompt profiles](#prompt-profiles)
- [Default prompts](#default-prompts)
- [Providers and models](#providers-and-models)
- [Max output tokens](#max-output-tokens)
- [Worked examples](#worked-examples)
- [Behavior and reliability](#behavior-and-reliability)
- [Settings summary](#settings-summary)

## When it runs

1. The engine transcribes the audio (segments, timestamps and, with [diarization](transcription-speakers.md#speakers-and-diarization), speakers).
2. The transcript is rendered with your [transcript output](transcription.md#output-where-the-transcript-goes) settings.
3. The LLM pass runs (`Post-processing with LLM...` in the status bar and dialog).
4. The result is written per **Destination**.

It runs on every transcription while enabled: transcribe-after-recording, the command and the menu action alike.

> **It is a separate, paid API call**, and the transcript text is sent to the chosen cloud provider (OpenAI, Anthropic, Google Gemini, Mistral or DeepSeek), even when transcription itself ran offline on whisper.cpp.

## Enabling it

1. Open **Settings > Advanced Audio Recorder**.
2. Turn on **Enable transcription**. The block is hidden while it is off.
3. Go to the **LLM post-processing** block, below **Transcript output** and **Auto chapters**.
4. Turn on **LLM post-processing**. The task, prompt profiles and engine appear below it.

## The five tasks

Pick one in **Post-processing task**:

| Task                          | What it does                                                                                          | What it preserves                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Clean up** (default)        | Fixes punctuation, capitalization and obvious recognition errors, adds paragraph breaks, drops filler | Exact wording and meaning, speaker labels and timestamps on their lines. Replaces the body |
| **Summarize**                 | Key points and action items as bullet lists under short headings                                      | Written as `### Summary` above `### Transcript`, which is unchanged                        |
| **Translate**                 | The transcript in another language, one line per segment                                              | Original kept. Translation written beside it with the same timings                         |
| **Custom**                    | Your instruction, sent verbatim. The reply replaces the body                                          | Whatever your instruction says                                                             |
| **Structure with a template** | The model fills a note template's parts (summary, action items, …)                                    | The transcript, wherever the template writes `{{transcript}}`                              |

- **Summarize** is generated from plain text (no timestamps or links are sent to the model).
- **Translate** goes into **Translate into** (English when empty). A file destination gets a second file named after the language (`recording.Spanish.srt`). A note gets the translation under a heading of its language. The pass sends numbered segments with their speakers and maps answers back by number, while the plugin keeps start, end and speaker, so **SRT and VTT come out translated with identical timecodes**. Long transcripts go in several calls sized to the output limit. A call whose line count does not match is asked once more, then those segments keep their original text. Unlike the engine's [speech translation](transcription.md#whisper-api-openai-compatible) (English only, Whisper API only), this works for any language on any engine.
- **Custom** adds nothing: no language clause, only the [run facts](#facts-of-the-run-in-a-prompt) you name. State the language and format you want.
- **Structure with a template** is described in [Note templates](note-templates.md): parts and formats, the transcript in a callout, shipped templates, properties, Templater, which template a note gets, and structuring an existing transcript.

## Prompt profiles

Each task has a catalogue of named prompts, shown below **Post-processing task** for the selected task:

| Task                          | Catalogue                       | Language handling                                                                    |
| ----------------------------- | ------------------------------- | ------------------------------------------------------------------------------------ |
| **Clean up**                  | **Cleanup prompt profiles**     | Transcript language (or every language of a mixed transcript) appended automatically |
| **Summarize**                 | **Summary prompt profiles**     | Transcript language appended automatically                                           |
| **Translate**                 | **Translation prompt profiles** | **Translate into** language appended automatically                                   |
| **Custom**                    | **Custom instruction profiles** | Nothing appended. Include your own language directive                                |
| **Structure with a template** | **Note template profiles**      | Model told to write in the transcript's language. A part's `language` overrides it   |

- A profile is a page with the prompt, a switch (named after the task) making it the one in use, and rename and delete, like dictionary and participant profiles. Clean up, Summarize and Custom each ship a **Default** profile, and **Clean up** also ships **Language lesson** (not in use until picked). Translate ships none, so it starts on None and uses the built-in prompt. A prompt from an older version moved into **Default**.
- Add profiles for what you run: a cleanup for interviews and one for lectures, a summary for standups and one for client calls.
- A prompt can be [read from a note](transcription-dictionary.md#profiles-read-from-a-note) (**Source** set to **Note**), sent verbatim with its Markdown and read again at each run. A missing or unreadable note keeps the last text, the entry says **Note missing**, and the run names it in a notice.
- **None** on Clean up, Summarize or Translate falls back to the built-in default. **Custom** has no default: with None or an empty profile the model only gets `Process the following transcript as instructed.`, so keep a profile selected.
- The appended language sentence is e.g. `Respond in the same language as the transcript.` or `The transcript language is en; respond in that same language.`, which is why the base prompts carry none.
- A transcript whose segments carry several languages (Gemini or Deepgram `nova-3` with several **Language** codes, see [Several languages in one recording](transcription.md#several-languages-in-one-recording)) gets instead, for cleanup:

```text
The transcript mixes uk, pl. Keep every line in the language it is written in, and do not translate any of it.
```

### Facts of the run in a prompt

Prompts can name facts of the run in double braces, filled in just before sending, in the note templates' [Handlebars](https://handlebarsjs.com/) notation (core Templates date notation accepted too). This works in cleanup, summary, translation, custom and chapter guidance prompts, for the task that runs. Chapters made after a run see the note the run wrote to. Chapters generated later see only the recording (so `{{title}}` is the recording's name and properties are empty).

<!-- prettier-ignore -->
```handlebars
Summarize the meeting "{{title}}" held on {{date recordedAt format="dddd, D MMMM"}} ({{duration}}).
{{#if participants}}The participants were {{join participants ", "}}; name them when you attribute an action item.{{/if}}
The project is {{properties.project}}.
```

| Variable                | What it holds                                                        |
| ----------------------- | -------------------------------------------------------------------- |
| `{{title}}`             | Name of the note the transcript goes to, or of the recording         |
| `{{notePath}}`          | Vault path of that note                                              |
| `{{recordingName}}`     | File name of the recording                                           |
| `{{recordingPath}}`     | Vault path of the recording                                          |
| `{{recordingLink}}`     | A link to the recording                                              |
| `{{recordedAt}}`        | When it was recorded. Format with `{{date recordedAt format="..."}}` |
| `{{durationSeconds}}`   | Length in seconds. `{{duration}}` writes `1:02:05`                   |
| `{{language}}`          | Transcript language, when the engine reported it                     |
| `{{participants}}`      | Names of the run's participant profile (list)                        |
| `{{speakers}}`          | Distinct speakers of the transcript (list)                           |
| `{{dictionary}}`        | Terms of the run's dictionary profile (list)                         |
| `{{tags}}`              | Tags of the note (list)                                              |
| `{{properties.<name>}}` | One property of the note                                             |

Write lists with `{{join participants ", "}}` or `{{#each participants}}...{{/each}}`. `{{#if ...}}...{{else}}...{{/if}}` drops a sentence when a fact is missing. Helpers (from obsidian-citation-extended): `eq`, `ne`, `gt`, `lt`, `and`, `or`, `not`, `default`, `upper`, `lower`, `trim`, `truncate`, `replace`, `join`, `split`, `quote`, `date`, `time`, `duration`.

- **Only properties a prompt names are read** and sent.
- **Unknown names are sent as typed**, so a JSON example like `{"owner": "{{owner}}"}` survives. Single braces are never touched.
- **A prompt that cannot be filled in is sent as typed**, with a notice.

The **Template variables** row on a profile page reports the first problem with its line and column as you type. Opening it lists every variable and helper with examples and a **Copy list** button.

![A cleanup prompt profile page with Source set to Typed text and the prompt typed into the settings, under a description naming the facts of the run the prompt can use](images/settings-llm-prompt-editor.png)

![The same page with Source set to Note, naming the note the prompt is read from](images/settings-llm-prompt-source-note.png)

## Default prompts

Used when no profile is selected or it is empty. Cleanup and summary get the language sentence appended, translation the target language. Cleanup also gets a glossary clause whenever the dictionary profile in use has terms, so garbled names are corrected ("кубернетис" to `Kubernetes`) without inserting terms nobody said.

**Clean up:**

> You are an expert transcription editor. You are given a raw, machine-generated transcript. Correct punctuation, capitalization, and obvious speech-to-text errors; insert sensible paragraph breaks; and remove filler artifacts only when they add no meaning. Do NOT summarize, translate, paraphrase, add, or omit content - preserve the speaker's exact wording and meaning. Preserve any speaker labels and timestamps exactly as they appear, keeping each on its original line. Return only the corrected transcript with no preamble.

**Language lesson** (second cleanup profile, see the [language lesson guide](use-cases/language-lesson.md)):

```text
You are an expert multilingual transcription editor. The transcript is a recording of a language lesson: a student learning a language talks with a tutor, and both switch between the language being learned and a language they share, between sentences or inside one sentence.

Languages
- Keep every phrase in the language it was spoken in, written in that language's own script and spelling.
- Never translate, and never respell a phrase of one language in another language's orthography.
- A word of one language quoted inside a sentence in the other stays as it was spoken.

Corrections
- Correct punctuation, capitalization, and clear speech-recognition errors.
- Do not rebuild a phrase from what a fluent speaker would probably have said, and never add words that were not spoken. When a passage cannot be corrected with confidence, leave it as it is.

The student's mistakes
- The student's mistakes are the record of the lesson. Keep their grammar, word choice, endings, and word order exactly as spoken, together with hesitations, self-corrections, and unfinished attempts.
- When the tutor corrects the student, keep both the student's version and the tutor's correction.
- Keep dictation, repeated words, and spelled-out letters as they were said.

Structure
- Keep every timestamp, audio link, and speaker label exactly as it appears, each line in its place and in its order.
- Do not merge, split, reorder, or omit lines, and add no headings, summaries, notes, language tags, or comments.

Return only the cleaned transcript, with no preamble and no code fence.
```

**Summarize:**

> You are an expert analyst. Summarize the following transcript into a concise set of key points and any action items, as Markdown bullet lists under short headings. Be faithful to the content and do not invent details. Return only the summary with no preamble.

**Translate:**

> You are an expert translator. You are given a machine-generated transcript, one line per spoken segment, in the form number|speaker|text. Translate the text field of every line faithfully, keeping the register and meaning of the original; do NOT summarize, merge, split, reorder, or omit lines. Return exactly one line per input line, in the same order and the same form, with the number and the speaker label copied over unchanged and only the text translated. Add no timestamps and no commentary, and return only the lines with no preamble.

**Custom** (a starting point to replace):

> Rewrite the following transcript as clean, well-structured Markdown notes. Preserve the original language and meaning, and return only the result with no preamble.

## Providers and models

**Post-processing engine** only chooses the service. Its endpoint, key and models are set once on its page under **Engines**, shared with every job that calls it. Other LLM jobs have their own engine rows: **Chapters engine** (auto chapters), **Context agents engine** (two-pass), and **Quick note rewrite engine** beside **Quick note transcription engine** ([Quick notes](quick-notes.md)). So a run can summarize with one service and title chapters with another.

| Provider               | Default model          | Seeded catalogue                                                                    | Default base URL                            |
| ---------------------- | ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------- |
| **OpenAI**             | `gpt-6.1-terra`        | `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-6-luna`                       | `https://api.openai.com/v1`                 |
| **Anthropic (Claude)** | `claude-opus-5-6`      | `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5`, `claude-fable-5-2`      | `https://api.anthropic.com/v1`              |
| **Google Gemini**      | `gemini-helium`        | `gemini-helium`, `gemini-3.5-flash-lite`, `gemini-4-neon`, `gemini-4-carbon`        | `https://generativelanguage.googleapis.com` |
| **Mistral**            | `mistral-large-latest` | `mistral-large-latest`, `mistral-small-latest`, `mistral-5-flash`, `mistral-5-nano` | `https://api.mistral.ai/v1`                 |
| **DeepSeek**           | `deepseek-flash`       | `deepseek-flash`, `deepseek-v4-pro`                                                 | `https://api.deepseek.com`                  |

- The **Model** row works as for transcription models ([Model picker](transcription.md#model-picker-and-language)). Its description links the provider's model list ([OpenAI](https://developers.openai.com/api/docs/models), [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview), [Gemini](https://ai.google.dev/gemini-api/docs/models), [Mistral](https://docs.mistral.ai/getting-started/models/models_overview), [DeepSeek](https://api-docs.deepseek.com/quick_start/pricing)). Each provider keeps its own catalogue and selection.
- **Base URL**: each provider keeps its own, so a gateway URL survives switching engines. Change it only for an OpenAI-compatible gateway or proxy.
- **Reasoning effort:** where a model is known to reason, the plugin asks for a low effort, and for none where the model does not reason by default (OpenAI GPT-5.1, 5.2 and 5.4), because these tasks gain nothing from reasoning while it is billed and counts against **Max output tokens**. That covers Claude, Gemini 2.5 and later, OpenAI GPT-5 and GPT-6, DeepSeek, Mistral Large 4 and Mistral 5. The context agents of two-pass mode ask OpenAI and DeepSeek models for no reasoning at all where the model offers that, and leave room for reasoning above their short answers, up to the engine's **Max output tokens**. An unknown model or a compatible server that refuses the effort, or the agents' fixed temperature, is asked again without it, and the refusal is remembered for the run. There is no setting for it.
- **Mistral** Large 4, which `mistral-large-latest` names, and Mistral 5 Flash and Nano always reason before they answer. The plugin asks them for the lowest effort and leaves the reasoning out of the result, but the reasoning still counts against **Max output tokens**. Mistral 5 costs less than a third of Large 4, and Mistral calls it a public preview.
- **DeepSeek** speaks the OpenAI chat format: `deepseek-flash` for everyday work, `deepseek-v4-pro` for harder prompts at about four times the price. Retired ids (`deepseek-chat`, `deepseek-reasoner`, `deepseek-v4-flash`) are not seeded. The estimate uses the weekday peak rate (01:00-04:00 and 06:00-10:00 UTC). Off-peak costs about half, less with prompt-cache hits.

![OpenAI engine settings with the base URL, API key keychain picker, model picker and max output tokens rows](images/settings-llm-provider-model.png)

![Anthropic engine settings with the base URL, API key keychain picker, model picker and max output tokens rows](images/settings-engine-anthropic.png)

### Shared API keys

A key belongs to the account, so it is linked **once** and read by every engine on that account:

| Account                | Key field                 | Read by                                                                                     |
| ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------- |
| **OpenAI**             | **OpenAI API key**        | [Whisper API](transcription.md#engines) and OpenAI post-processing                          |
| **Google Gemini**      | **Google Gemini API key** | [Gemini](transcription.md#engines), which transcribes and writes                            |
| **Mistral**            | **Mistral API key**       | [Voxtral](transcription.md#engines) and Mistral chat (one endpoint and key, two catalogues) |
| **Anthropic (Claude)** | **Anthropic API key**     | Anthropic only (it does not transcribe)                                                     |
| **DeepSeek**           | **DeepSeek API key**      | DeepSeek only, so pointing a job at it leaves transcription untouched                       |

Guides: [Anthropic](use-cases/anthropic-api-key.md) · [OpenAI / Whisper](use-cases/openai-whisper-api-key.md) · [Gemini](use-cases/gemini-api-key.md) · [Mistral](use-cases/mistral-api-key.md). For DeepSeek, create a key at [platform.deepseek.com](https://platform.deepseek.com/api_keys) and link it on its page.

> Keys live in Obsidian's keychain (**Settings > Keychain**) on this device, never in `data.json` or diagnostics. The keychain does not sync, so each device (and on desktop each vault) needs the key linked once.

## Max output tokens

**Max output tokens** caps the reply length. It is on the engine's page under **Engines** and applies to every job using that engine.

| Setting               | Range      | Default                   |
| --------------------- | ---------- | ------------------------- |
| **Max output tokens** | 512-200000 | 4096 (64000 for DeepSeek) |

- Any whole number is accepted, so budgets from a model's docs (8000, 32000, 128000) can be typed in. The upper bound only guards against typos. The model's own limit is the real one, and a budget above it is refused by the service, which names its maximum.
- When the reply hits the cap it is **truncated, the step fails and the raw transcript is kept**. Higher caps cost more and take longer. Summaries fit the default. **Clean up** and **Translate** rewrite the whole transcript and need more.
- On OpenAI-compatible endpoints the budget is first sent under the original field name and, only if the endpoint refuses it by name, under OpenAI's current one. (A server that silently drops an unknown field would otherwise lose the truncation guard.) The answer is remembered per endpoint.

### How large to set it

A two-speaker, hour-long lesson written with timecode links and speaker names measured 36 626 tokens (November 27, 2026), about 600 tokens per minute. A reasoning model spends part of the same cap on reasoning: `deepseek-flash` used 17 552 of 50 000 in one run and nearly all in another, and both answers were cut. The plugin has since started asking DeepSeek for a low effort, which should need less, but no new measurement exists. Allow at least double for such models, which is why DeepSeek starts at 64000 (DeepSeek's own thinking-mode default). From that one measurement:

| Recording, min | Transcript alone, tokens | With a reasoning model, tokens |
| -------------- | ------------------------ | ------------------------------ |
| 10             | 6000                     | 12000                          |
| 30             | 18000                    | 36000                          |
| 60             | 37000                    | 74000                          |
| 120            | 73000                    | 146000                         |

When an answer is cut, the notice names the engine, the cap, the reasoning share and where to raise it, and for cleanup or translation how large the cap must be:

```text
LLM post-processing failed; saving the raw transcript. DeepSeek stopped at its output token limit of 50000, 17552 of them spent on reasoning, so the answer is incomplete. Raise Max output tokens on the DeepSeek page under Engines, or choose a model with a larger output limit. This task writes the whole transcript again, about 36626 tokens here, so the limit has to be at least 54178.
```

### Other answers that are not used

An answer that did not end on its own is never saved, not even in part: the transcript stays as it was, and the notice names the engine and the service's own reason.

| What happened                                                             | What to do                                               |
| ------------------------------------------------------------------------- | -------------------------------------------------------- |
| The prompt and the answer filled the model's context window               | Use a shorter recording or a model with a larger context |
| Gemini reached the most it writes in one request, below your cap          | Use a shorter recording or choose another model          |
| The model declined, or a content filter blocked the request or the answer | Change the prompt or choose another model                |
| The service broke the answer off, for example when overloaded             | Try again or choose another model                        |

A long translation goes in several calls, and there a declined or interrupted call costs only its own segments. It is asked once more, then those segments keep their original text and the rest of the translation is saved, without a notice. A call the provider keeps refusing as busy costs only its segments too, once its [attempts](#behavior-and-reliability) are spent, and so does a gateway timeout (504, 524) after the first translated lines. The other calls may meet the same refusal, so a notice then says that part of the transcript was not translated, and why. A gateway timeout before anything was translated ends the step at once, because the other calls would meet the same limit. When no call gave a translation, the step fails with the service's reason as above.

What the service billed for such an answer still counts into **Spent this session**.

## Worked examples

Illustrative. Wording depends on the model and prompt. Raw transcript:

```text
so um yeah i think the the main thing is we need to ship the the beta by friday and uh
get feedback from the the early users before we lock the api
```

After **Clean up** (wording kept, punctuation, filler and doubled words fixed, timestamps and speakers would stay on their lines):

```text
So, I think the main thing is we need to ship the beta by Friday and get feedback from
the early users before we lock the API.
```

**Summarize** (the `### Summary` and `### Transcript` wrappers come from the plugin, the rest from the model):

```markdown
### Summary

#### Key points

- Ship the beta by Friday.
- Gather feedback from early users before locking the API.

#### Action items

- [ ] Prepare the beta build for Friday.
- [ ] Collect early-user feedback ahead of the API freeze.

### Transcript

So, I think the main thing is we need to ship the beta by Friday and get feedback from
the early users before we lock the API.
```

## Behavior and reliability

- **Best-effort.** A failed call (bad key, network, timeout, blocked or empty answer) keeps the **raw transcript** with the notice `LLM post-processing failed; saving the raw transcript.` and the reason.
- **A passing refusal is waited out.** When the provider answers that it is busy or that you sent too many requests, the same request is sent up to three times, after the pause it asks for or from two seconds, and the progress line says so with **Retrying the LLM request**. A job of several calls (a note template, a long translation, the context agents) waits two minutes in all, and once one call has given up the rest are tried once. A request that hit the timeout below, or that a gateway in front of the provider timed out (504, 524), is not repeated, because it may still be running and billed.
- **Timeout:** each LLM request has a fixed 5-minute limit, separate from the transcription **Request timeout**.
- **Cancel** reaches the LLM request at once. A call already sent finishes in the background and may be billed, but nothing is written and the run is reported as cancelled. The same applies to [context agents](transcription-dictionary.md#advanced-two-pass-transcription) and [auto chapters](transcription.md#auto-chapters). Closing the dialog cancels. [Minimize](transcription.md#progress-and-minimizing) keeps the run going.
- **Truncation is never silent**: a reply cut by the token limit (or blocked by Gemini's safety policy) fails the step, so you never get a half-cleaned transcript.
- **Incomplete-transcription warnings survive**: the callout is added after post-processing, so a pass that replaces the body cannot remove it.

## Settings summary

Under **Settings > Advanced Audio Recorder > Transcription > LLM post-processing**:

| Setting                         | Description                                                                       | Default                   |
| ------------------------------- | --------------------------------------------------------------------------------- | ------------------------- |
| **LLM post-processing**         | Run an LLM pass after transcription                                               | Off                       |
| **Post-processing task**        | Clean up / Summarize / Translate / Custom / Structure with a template             | Clean up                  |
| **Translate into**              | Target language, English when empty (Translate)                                   | empty                     |
| **Cleanup prompt profiles**     | Prompts for Clean up. None = built-in default                                     | Default profile           |
| **Summary prompt profiles**     | Prompts for Summarize. None = built-in default                                    | Default profile           |
| **Translation prompt profiles** | Prompts for Translate. None = built-in default                                    | None                      |
| **Custom instruction profiles** | Instructions sent verbatim (Custom)                                               | Default profile           |
| **Note template profiles**      | Templates whose parts the model fills. None keeps the transcript                  | None                      |
| **Template output**             | Into the recording's note / As a note of its own                                  | Into the recording's note |
| **Task style**                  | How `tasks` parts write who and when: Plain text / Dataview fields / Tasks plugin | Plain text                |
| **Post-processing engine**      | OpenAI / Anthropic (Claude) / Google Gemini / Mistral / DeepSeek                  | OpenAI                    |

On each engine's page under **Engines**: **Base URL**, **API key**, **Model**, **Model catalogue** and **Max output tokens** (see [Providers and models](#providers-and-models)).

Related: [Transcription](transcription.md) · [Note templates](note-templates.md) · [Settings reference](settings-reference.md) · [Meeting notes workflow](use-cases/meeting-notes-workflow.md) · [Quick notes](quick-notes.md), which rewrite dictation with profiles of the same kind.

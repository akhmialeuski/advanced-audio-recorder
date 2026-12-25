# Dictionary and two-pass transcription

Names, abbreviations and jargon are what engines mishear most. A **dictionary profile** biases recognition toward your terms, and **advanced two-pass transcription** goes further by re-listening with context mined from a first draft. Part of [Transcription](transcription.md).

- [Biasing recognition toward your own terms](#biasing-recognition-toward-your-own-terms)
- [Profiles read from a note](#profiles-read-from-a-note)
- [Terms a note template collected](#terms-a-note-template-collected)
- [How each engine uses the list](#how-each-engine-uses-the-list)
- [Advanced two-pass transcription](#advanced-two-pass-transcription)

## Biasing recognition toward your own terms

Dictionary profiles sit behind the **Advanced settings** master switch (**Settings > Advanced Audio Recorder > Transcription > Advanced settings**), off by default. With it off, a recording transcribes in one plain pass with no biasing.

A profile is a named glossary, one term per line, so standup, legal or medical meetings can each have their own list instead of one diluted glossary. A term may contain spaces. Blank lines and case-insensitive duplicates are ignored.

- **Dictionary profiles** opens a list of the saved profiles with a filter, each entry showing its term count and whether it is in use, plus **Add profile**.
- A profile's page holds its terms across the full width, a **Dictionary profile** switch that makes it the default, and **Rename profile**, **Duplicate profile** and **Delete profile**. Every kind of profile has these three. Names are unique.
- In the **Transcribe audio** dialog you pick the profile for a run, or **None**. The last pick becomes the default for the next dialog and for transcribe-on-save.

![A dictionary profile page with Source set to Typed text and the terms typed into the settings](images/settings-dictionary-profiles.png)

## Profiles read from a note

A long glossary is easier to keep as an ordinary note: edited in the editor, synced and versioned, linked to its project, editable on a phone. The same works for participant rosters, chapter guidance and post-processing prompts (a prompt is sent exactly as the note holds it, Markdown included).

- Every profile page has a **Source** row: **Typed text** keeps the text field. **Note** shows a **Note** row that suggests vault notes, plus **Open note** once one is picked.
- The description under **Source** says what applies: `Uses the text typed in the settings.`, `Uses the text of Glossaries/Standup.md.`, or, with **Note** chosen but nothing picked, `No note picked yet.` (the typed text still applies, closing the settings returns to **Typed text**).
- Picking a note for a profile with typed text asks first: an empty note is offered the typed text. Any other note replaces it after confirmation. An unreadable note is not picked.
- The profile's text is the note's text below its frontmatter. Transcription and chapter generation read it as they start, and **Rename speakers** as it opens, from the open editor if any, so a fresh edit applies.
- **Markdown is read as rendered:** bullets, numbers and checkboxes (also in callouts) yield the bare terms. A link yields its shown name. Bold, italic, highlight and inline code yield their text. Strikethrough and embeds yield nothing. Headings, rules, tables, code blocks, `%%` comments and callout titles are skipped. Each line is one term. Typed text follows the same rules.
- Renaming or moving the note (or its folder) inside Obsidian keeps the link. If the note disappears or cannot be read (locked by another program), the text last read is used: **Source** says `Uses the text last read from Glossaries/Standup.md, which is missing.`, and a run names the note in a notice and continues.
- Catalogue entries say where the text comes from, for example `In use, note, 12 terms`, `Typed text, 3 terms` or `Note missing, 12 terms`, and the pickers in the settings and in the **Transcribe audio**, **Generate chapters** and **Rename speakers** dialogs repeat the **Source** line.
- Switching back to **Typed text** puts the note's current text into the field. Emptying the **Note** field keeps the page on a note until another is picked.

![The same page with Source set to Note, the Note row holding the path of the note, and an Open note action below it](images/settings-profile-source-note.png)

![The Source row naming the text last read from a note that is missing, with No note at this path under the Note row](images/settings-profile-source-note-missing.png)

![The Dictionary profile row with a line naming the text the profile in use applies](images/settings-profile-picker-note.png)

![The Transcribe audio dialog rows for the participant and dictionary profiles, each naming the text it applies](images/transcribe-dialog-dictionary.png)

## Terms a note template collected

A [note template](note-templates.md) part with `format="terms"` collects names, acronyms and systems said in the recording. When a transcription run collected terms the dictionary in use lacks, its final notice gets **Add new terms to the dictionary**. The dialog lists them with a switch each. **Add** appends the chosen ones to the run's dictionary profile (or the end of its note, continuing its list).

- Not offered: terms already in the profile or its note (any case, including ones added meanwhile), names in the run's participant profile, and terms a part's `max` left out.
- No button when nothing is new, no dictionary profile is selected, or **Advanced settings** is off. [Structure transcript with a template](note-templates.md#structuring-a-transcript-you-already-have) writes terms into the note but offers none.
- A term Markdown would read differently, such as `__init__`, is written in backticks.

![The Add terms to the dictionary dialog for dictionary profile Platform, with a switch for each of four collected terms, SLO and canary release switched on, above the Add and Cancel buttons](images/dialog-dictionary-terms.png)

## How each engine uses the list

| Engine                          | How terms are sent                                                                                                                 | Limit                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Deepgram Nova-3                 | `keyterm` parameters (keyterm prompting)                                                                                           | 100 keyterms and 500 keyterm tokens                            |
| Deepgram Nova-2 and older       | `keywords` parameters (keyword boosting, favours single words)                                                                     | 100 keywords                                                   |
| Deepgram hosted Whisper models  | Not supported: the dictionary is not applied and a notice says so                                                                  | -                                                              |
| Whisper API / local whisper.cpp | Recognition prompt (`prompt` field / `--prompt`, placed before your extra args so your own `--prompt` wins)                        | about 224 tokens                                               |
| Google Gemini                   | Folded into the instruction sent with the audio                                                                                    | -                                                              |
| Mistral Voxtral                 | `context_bias`. Multi-word terms joined with underscores (`affordable_health_care`), or as written on Voxtral Transcribe 3 and 3.1 | 100 terms                                                      |
| AssemblyAI                      | `keyterms_prompt`                                                                                                                  | 6 words per phrase. 1000 words in total (200 on `universal-2`) |

Terms that do not fit are trimmed from the end and a notice says so. Length is measured conservatively (by bytes), so short abbreviations, punctuation and non-Latin scripts such as Cyrillic may fit fewer terms than a character count suggests. Keyterm prompting on Nova-3 targets English and Deepgram's multilingual setup, so biasing a specific non-English **Language** may have no effect (see [Deepgram keyterm docs](https://developers.deepgram.com/docs/keyterm)).

## Advanced two-pass transcription

**Advanced two-pass transcription** is a sub-toggle of **Advanced settings**, below the dictionary profiles. It applies the method of _Whisper: Courtside Edition_ (arXiv:2602.18966): the recording is transcribed twice:

1. The first pass transcribes the recording as usual.
2. LLM agents mine that draft for the topic, proper names, jargon and especially English terms and acronyms spoken inside another language.
3. The second pass re-decodes the same audio biased toward them, asking for the language the first pass detected.

Unlike an LLM edit of the text, it really re-listens.

It targets what one pass gets wrong most stubbornly, for example in Russian technical meetings: inflected proper names, jargon, and English terms a single pass transliterates ("кубернетис", "си ай си ди") instead of writing `Kubernetes`, `CI/CD`.

- **Cost:** two engine passes (about 2x cost and time) plus four to six sequential LLM calls on the **Context agents engine** (its own row, so it can differ from post-processing). A keyword-biased engine such as Deepgram skips the topic and sentence agents. Regular LLM post-processing still runs afterwards on whichever pass won.
- **Per run:** the **Transcribe audio** dialog has its own toggle, defaulting to the saved setting.
- **How the bias is sent** mirrors the dictionary: one natural sentence for Whisper API and whisper.cpp (most valuable terms last, where their prompt weighs most), keyterms/keywords ahead of the dictionary's on Deepgram Nova, folded into the instruction on Gemini. A Deepgram hosted Whisper model cannot bias, so the run falls back to one pass with a notice, before any LLM call.
- **It reuses your dictionary** as context candidates, and keeps only terms the draft gives evidence for, so an off-topic dictionary cannot inject words.
- **Second-pass length safeguard** (default 0.8): the second pass is kept only if its text is at least this fraction of the first. A shorter one dropped content and is discarded.
- **Language check:** the second pass asks for the language the first detected, and any part that came back in another language discards the second pass (Voxtral reads no language hint, so this check matters there).
- **Best-effort:** a failed agent, failed second pass, too-short result or language drift keeps the first transcript, so a paid transcription is never lost. Diarization and timecode links work on whichever is kept.

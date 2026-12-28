# Note templates

The **Structure with a template** task of [LLM post-processing](llm-post-processing.md) writes the note from a **note template profile**: your own Markdown with **parts** the model fills from the transcript. The full notation is in [Template notation](dev/template-notation.md).

- [Writing a template](#writing-a-template)
- [Part settings and formats](#part-settings-and-formats)
- [The transcript in a template](#the-transcript-in-a-template)
- [Shipped templates](#shipped-templates)
- [Properties and a note of its own](#properties-and-a-note-of-its-own)
- [Templater commands](#templater-commands)
- [Which template a run applies](#which-template-a-run-applies)
- [Structuring a transcript you already have](#structuring-a-transcript-you-already-have)

## Writing a template

A part stands where its result goes, and its body is the instruction for it:

![A note template profile page with Source set to Typed text, a template holding a summary part, an action items part and the transcript typed into it, the Apply to notes tagged row set to meeting/weekly and the Apply to notes in folder row set to Meetings, and the Template variables row saying no problems were found](images/settings-note-template-page.png)

<!-- prettier-ignore -->
```handlebars
# {{title}}

{{date recordedAt format="dddd, D MMMM YYYY"}} · {{duration}}{{#if participants}} · {{join participants ", "}}{{/if}}

## Summary

{{#part "summary" format="bullets" max=3}}
The three things that matter from this meeting, most important first. Leave out greetings, small talk and anything nobody acted on.
{{/part}}

## Action items

{{part "actions" format="tasks" profile="Action items"}}

## Blockers

{{#part "blockers" format="bullets"}}
What stops a participant from moving on, as they said it. Name who is blocked.
{{/part}}

## Transcript

{{transcript callout="quote" title="Full transcript" folded=true timestamps=false}}
```

- **One call for all parts.** The model reads the transcript once and answers every part, which is cheaper and more consistent. `separate=true` gives a part its own call.
- **The model answers with data, the plugin writes the Markdown**, so a list cannot come back broken.
- Templates and part instructions can use every [fact of the run](llm-post-processing.md#facts-of-the-run-in-a-prompt), plus `{{transcript}}` and `{{parts.summary}}` (a part's result, e.g. in `{{#if parts.actions}}...{{/if}}`). A part inside a condition is asked for only when the condition holds.
- The model is told the recording's title, date, length and participants, the dictionary terms in use, and to write in the transcript's language.
- Pick the template for one run in the **Transcribe** dialog under **Post-processing task**.
- The **Template variables** row checks the template as you type: parts without a name or instruction, unknown formats or settings, wrongly typed values (a quoted `max="5"` or `folded="true"`, which the run would ignore), a part inside a repeat, an unknown profile, `{{parts.name}}` naming no part, a transcript written twice or with a setting it does not take. The cost estimate counts the template's calls.

How a template degrades:

- A failed call empties only its own parts. The rest is written and a notice names what is missing. Only if every call fails is the plain transcript kept.
- A part naming a missing profile is left out, with a notice.
- A template that cannot be rendered (e.g. two parts with one name), or no template selected, keeps the plain transcript, with a notice.

## Part settings and formats

| Setting of a part        | What it does                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `format="..."`           | The part's format (below). `prose` by default                                                                                              |
| `max=5`                  | Most items a list keeps                                                                                                                    |
| `empty="remove"`         | When nothing was found: `remove` (default) drops the part with the heading above it, `keep` leaves it empty, other text is written instead |
| `profile="Action items"` | Instruction from a custom, summary or cleanup prompt profile of that name (looked up in that order). Not together with a typed instruction |
| `language="German"`      | Writes this part in another language                                                                                                       |
| `separate=true`          | Asks for the part in its own call                                                                                                          |
| `callout="success"`      | Puts the result in a callout. `title="..."` and `folded=true` shape it                                                                     |
| `property="summary"`     | Writes the result to that note property instead of the body ([below](#properties-and-a-note-of-its-own))                                   |
| `as="list"`              | The type of that property: `text` (default), `number`, `checkbox`, `list`, `date` or `datetime`                                            |
| `inline=false`           | Keeps the part out of its place, so `{{parts.title}}` can write it elsewhere, e.g. in a heading                                            |
| `model=false`            | Uses the part's body (with run facts filled in) as its result. No model call                                                               |

Each format, with the model's answer and the Markdown the plugin writes:

| Format      | Model answers                                                         | Plugin writes                                              | Own settings                                                                                   |
| ----------- | --------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `prose`     | `"The deck is late, and Ben sends it on Friday."`                     | The paragraph                                              |                                                                                                |
| `bullets`   | `["The deck is late", "Ben sends it on Friday"]`                      | `- The deck is late` …                                     |                                                                                                |
| `numbered`  | `["Export the slides", "Send them to the client"]`                    | `1. Export the slides` …                                   |                                                                                                |
| `tasks`     | `[{ "text": "Send the deck", "owner": "Ben", "due": "2026-10-01" }]`  | `- [ ] Send the deck (Ben, due 2026-10-01)`                | `style="dataview"`: `[owner:: Ben] [due:: 2026-10-01]`. `style="tasks"`: `(Ben) 📅 2026-10-01` |
| `decisions` | `[{ "decision": "Ship Friday", "reason": "QA is done" }]`             | `- **Ship Friday**: QA is done`                            |                                                                                                |
| `terms`     | `[{ "term": "OKR", "definition": "Objectives and key results" }]`     | `- **OKR**: Objectives and key results`                    | `layout="table"` writes a Term / Definition table                                              |
| `outline`   | `[{ "title": "Budget", "points": ["Over by 5%", "Freeze hiring"] }]`  | `- **Budget**` with the points nested under it             |                                                                                                |
| `quotes`    | `[{ "quote": "We ship Friday.", "speaker": "Anna", "time": "1:05" }]` | A quote block ending `- Anna, [[standup.webm#t=65\|1:05]]` |                                                                                                |
| `table`     | `[{ "Owner": "Ben", "Task": "Send the deck" }]`                       | A table with those columns                                 | `columns="Owner, Task, Due"`, required                                                         |
| `callout`   | `"Ship Friday."`                                                      | `> [!tip] Key points` / `> Ship Friday.`                   | `type="tip"`, `title="Key points"`, `folded=true`                                              |

<details>
<summary>Every format by example, as the plugin writes it</summary>

`prose`:

```json
"The deck is late, and Ben sends it on Friday."
```

```markdown
The deck is late, and Ben sends it on Friday.
```

`bullets`:

```json
["The deck is late", "Ben sends it on Friday"]
```

```markdown
- The deck is late
- Ben sends it on Friday
```

`numbered`:

```json
["Export the slides", "Send them to the client"]
```

```markdown
1. Export the slides
2. Send them to the client
```

`tasks`:

```json
[{ "text": "Send the deck", "owner": "Ben", "due": "2026-10-01" }]
```

```markdown
- [ ] Send the deck (Ben, due 2026-10-01)
```

`tasks` with `style="dataview"`:

```json
[{ "text": "Send the deck", "owner": "Ben", "due": "2026-10-01" }]
```

```markdown
- [ ] Send the deck [owner:: Ben] [due:: 2026-10-01]
```

`tasks` with `style="tasks"`:

```json
[{ "text": "Send the deck", "owner": "Ben", "due": "2026-10-01" }]
```

```markdown
- [ ] Send the deck (Ben) 📅 2026-10-01
```

`decisions`:

```json
[{ "decision": "Ship Friday", "reason": "QA is done" }]
```

```markdown
- **Ship Friday**: QA is done
```

`terms`:

```json
[{ "term": "OKR", "definition": "Objectives and key results" }]
```

```markdown
- **OKR**: Objectives and key results
```

`decisions` with `callout="success" title="Decided"`:

```json
[{ "decision": "Ship Friday", "reason": "QA is done" }]
```

<!-- prettier-ignore -->
```markdown
> [!success] Decided
> - **Ship Friday**: QA is done
```

`terms` with `layout="table"`:

```json
[{ "term": "OKR", "definition": "Objectives and key results" }]
```

<!-- prettier-ignore -->
```markdown
| Term | Definition                 |
| ---- | -------------------------- |
| OKR  | Objectives and key results |
```

`outline`:

```json
[{ "title": "Budget", "points": ["Over by 5%", "Freeze hiring"] }]
```

<!-- prettier-ignore -->
```markdown
- **Budget**
	- Over by 5%
	- Freeze hiring
```

`quotes`:

```json
[{ "quote": "We ship Friday.", "speaker": "Anna", "time": "1:05" }]
```

<!-- prettier-ignore -->
```markdown
> We ship Friday.
> - Anna, [[standup.webm#t=65|1:05]]
```

`table` with `columns="Owner, Task"`:

```json
[{ "Owner": "Ben", "Task": "Send the deck" }]
```

```markdown
| Owner | Task          |
| ----- | ------------- |
| Ben   | Send the deck |
```

`callout` with `type="tip" title="Key points"`:

```json
"Ship Friday."
```

```markdown
> [!tip] Key points
> Ship Friday.
```

</details>

A `terms` part's new terms are [offered to the dictionary](transcription-dictionary.md#terms-a-note-template-collected) after a transcription run. A `tasks` part follows the **Task style** setting unless it sets `style`. It starts as plain text because the plugin cannot tell which syntax your Tasks plugin uses.

**Robustness.** Answers in the wrong shape are repaired where possible: a list sent as one string of lines, strings instead of objects (`terms` and `decisions` split at the first colon), a single object instead of a list, leftover list markers or checkboxes, a timestamp in brackets (`[1:05]`). Table columns are padded to the widest cell as shown on screen. A `[[link]]` the model writes is kept as text (a model never links or creates notes), `|` and line breaks cannot break a table row, and a due date that is not a calendar date (`next week`) is left out.

## The transcript in a template

`{{transcript}}` writes the transcript as your [transcript output](transcription.md#output-where-the-transcript-goes) settings do. Its settings change that for this template only:

| Setting                              | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `callout="quote"`                    | Whole transcript in a callout of that type. `callout=true` uses `note` |
| `title="Transcript"`, `folded=true`  | Callout title, and whether it starts closed                            |
| `timestamps=false`, `speakers=false` | Leaves timestamps or speakers off every line. `true` forces them on    |
| `chapters=true`, `chapters=2`        | Sections under the chapters, headed at that level (`true` = level 3)   |

`chapters=` needs existing chapters, so it splits only when you [structure an existing transcript](#structuring-a-transcript-you-already-have). A transcription run makes chapters after the note.

A folded callout keeps a long meeting to one line below the summary. Renaming speakers, splitting or merging lines and filling in failed parts still work inside it, because the template's choices are recorded with the note.

![The Transcript section of a note in Reading view with the transcript in a folded quote callout titled Transcript, shown as one line until it is opened](images/transcript-callout-folded.png)

![The same callout open, each line starting with a timecode link to its moment, the speaker in bold and what they said](images/transcript-callout-open.png)

For a shape of your own, repeat over `turns` (each has `speaker`, `start` in seconds, `timecode` like `1:05`, `link` and `text`, consecutive lines of one speaker are merged as your settings merge them):

<!-- prettier-ignore -->
```handlebars
{{#each turns}}
- {{link}} **{{speaker}}**: {{text}}
{{/each}}
```

The transcript can be written only once. Twice or inside a repeat is an error.

## Shipped templates

Five templates ship with the plugin, plus the **Action items** custom prompt profile four of them use. None is selected: pick one under **Note template profiles** or copy and edit it. An older install receives each once. Your edits are kept and deleted ones do not return.

| Template                    | Parts                                                                                             | Transcript                          |
| --------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------- |
| **Daily sync**              | Summary (three points), action items, blockers                                                    | Folded, without timestamps          |
| **Architecture discussion** | Decisions with reasons and rejected alternatives in a callout, open questions, tasks, terms table | Folded                              |
| **Lecture**                 | Nested notes in teaching order, terms with definitions, up to seven self-check questions          | Folded                              |
| **Interview**               | Topics, up to five linked quotes, agreements                                                      | Open, with timestamps and speakers  |
| **One-on-one**              | Up to five discussion points, agreements, what to prepare next time                               | Not written: the recording keeps it |

The daily sync is the template above. With no blockers or tasks named, empty sections disappear:

```markdown
# Weekly sync

Thursday, 26 November 2026 · 12:41 · Anna, Ben

## Summary

- The release moves to Friday, since QA needs one more day.
- The new onboarding flow is ready for review.
- Support tickets are back to the usual volume.

## Transcript

> [!quote]- Full transcript
> **Anna** Morning, everyone. Let us start with the release.
>
> **Ben** QA needs one more day, so Friday.
```

## Properties and a note of its own

`property="name"` writes a part's result to the note's frontmatter, so Dataview or Bases can read it. It is text unless `as` names another type. Nothing of the part (heading included) stays in the body unless the template writes `{{parts.name}}`. Other properties are kept. An empty result leaves the property as it was. With `model=false` a part turns a run fact into a property without a model call:

<!-- prettier-ignore -->
```handlebars
{{#part "decision" property="decision"}}
The one decision the meeting took, in a sentence.
{{/part}}

{{#part "people" property="participants" as="list" model=false}}{{join participants ", "}}{{/part}}

{{#part "due" property="due" as="date"}}The deadline the meeting agreed on.{{/part}}
```

| Type       | The result it takes                                                           | In the note        |
| ---------- | ----------------------------------------------------------------------------- | ------------------ |
| `number`   | Digits, with a dot for decimals and nothing between thousands                 | `42`               |
| `checkbox` | `true`, `false`, `yes` or `no`                                                | `true`             |
| `list`     | An item per line (list markers are dropped), or one line with commas          | One value per item |
| `date`     | `2026-12-27`; a time after it is dropped                                      | `2026-12-27`       |
| `datetime` | `2026-12-27T14:05` or `2026-12-27 14:05`; seconds and a time zone are dropped | `2026-12-27T14:05` |

Which types a part can take depends on its format, and the editor reports the rest:

| Format of the part                                   | Types             |
| ---------------------------------------------------- | ----------------- |
| `prose`                                              | All               |
| `bullets`, `numbered`, `tasks`, `decisions`, `terms` | `text` and `list` |
| `outline`, `quotes`, `table`, `callout`              | `text`            |
| `terms` with `layout="table"`                        | `text`            |

A list keeps at most `max` items. A property of a type other than `text` takes no `callout`.

With a type set on a `prose` part, the model is told the form to answer in. The list formats already ask for one item at a time. A result that still does not fit is written as text, so nothing is lost. Obsidian reads the type from the value. A type you set for the property yourself in Obsidian stays in force: the plugin never changes it.

Reading a property sends its value to the model. Writing one sends nothing.

**Template output** (in the settings, and per run in the **Transcribe** dialog):

- **Into the recording's note** (default): inserted under the **Transcript heading**. Properties go to that note.
- **As a note of its own**: a note next to the recording named after it and the template (`standup - Daily sync.md`, numbered if taken), linked under the **Transcript heading** of the recording's note. Properties go to the new note.

![The LLM post-processing settings with Task set to Structure with a template, the Note template profile row set to Weekly sync, and the Template output row set to Into the recording's note](images/settings-llm-template-output.png)

A run with no note to write into (**Transcribe audio** on the recording itself), or whose destination keeps the transcript out of the note (**File** or **Link**), writes the template's note as a note of its own.

## Templater commands

With [Templater](https://github.com/SilentVoid13/Templater) enabled, a template can hold its commands (`<% tp.file.title %>`, `<% tp.date.now("YYYY-MM-DD") %>`, `<%* %>` blocks). They run on the template before its parts are read, so they can decide which parts exist:

<!-- prettier-ignore -->
```handlebars
# <% tp.file.title %>

<%* if (tp.file.folder(true).startsWith("Clients")) { %>
## Commitments to the client

{{#part "commitments" format="bullets"}}What we promised the client.{{/part}}
<%* } %>
```

- **Commands are code on your device.** Read a shared template's commands before using it.
- They run only on the template's own text, never on the transcript or model output. Templater itself can still run other text: through `tp.file.include` (include only your own notes), and with its **Trigger Templater on new file creation** on, on every new note, including transcript files and notes of their own, so add your recordings folder to Templater's **Excluded folders**.
- `tp.file` is the note the recording is in. A recording in no note has nothing to run for: the commands stay as typed, with a notice.
- A command may rename or move the note. The run writes where it ended up. Prompt-profile notes named only by command output are read after the commands run.
- `tp.file.cursor` stays as text, and `tp.hooks.on_all_templates_executed` waits for Templater's own next template.
- A template the commands leave empty writes no note (a transcription keeps the transcript, **Structure transcript** writes nothing), with a notice.
- Without Templater, or when one command fails, all commands stay as typed (with Templater's error in the notice). What a command already did, such as a rename, is not undone. Conditions in commands then do not apply, so their parts are asked for. The cost estimate and the page's check read the template as typed.

## Which template a run applies

When a run writes into a note, the first of these that decides wins:

1. **A pick for this run**: in the **Transcribe** or **Structure transcript with a template** dialog, or `template=` on the command line.
2. **The text of a [template-file preset](transcription-presets.md#presets-kept-as-template-files)** the run uses (named _carried by the run preset's template file_).
3. **The note's `note-template` property**, naming a template (any case). An unknown name falls back to the selected template, with a notice. With none selected, **Structure transcript** and `structure` fall back to the recording's last template, else the first.
4. **A tag of the note** declared under a template's **Apply to notes tagged**. Nested tags count (`meeting` covers `#meeting/weekly`). Among several, the first template in the list wins.
5. **A folder** declared under **Apply to notes in folder**, including subfolders (`Meetings` covers `Meetings/2026/standup.md`, not `Meetings old/`). The deepest declared folder wins.
6. **The template the settings or the run preset select** (named _selected in the settings or the run preset_). A note's rule beats a preset's template.

<!-- prettier-ignore -->
```yaml
---
note-template: Weekly sync
---
```

Tags and folders are declared on the template's own page, so a rule cannot outlive its template. The note's words are never read for matching. The dialogs open on the chosen template and say why (_Applies, picked by the folder Meetings._). Picking another wins for that run. Runs without a dialog (transcribe-on-save, the queue, the command line) name the template and reason in a notice afterwards.

## Structuring a transcript you already have

**Structure transcript with a template** (context menu, embed menu, palette) applies a template to the existing transcript without transcribing again, so trying another template costs only its calls.

![The Structure transcript with a template dialog for a recording, with the Note template profile row set to Weekly sync, the Template output row set to Into the recording's note, the note the result is inserted into, and the estimated cost of the template's calls for a ten-minute transcript above the Structure and Cancel buttons](images/dialog-structure-transcript.png)

- It finds the transcript as [Generate chapters](transcription.md#auto-chapters) does (recorded outputs first, then files and notes nearby).
- It opens on the template the note calls for, else the one last used for this recording, else the selected one. Shows the cost. And writes where **Template output** says (into the note the recording was reached through, or a note of its own, a recording reached without a note always gets one).
- It stays open with **Cancel** while the model works. Closing cancels. Without a transcript or any template it says which is missing.

Differences from a template applied during transcription:

- `{{transcript}}` and `turns` come from the lines found, speakers in the text, and every timecode is plain text rather than a link (otherwise the result would be read back as transcript lines).
- `{{chapters}}` lists the recording's chapters with timecodes (empty without chapters).
- `terms` parts are not offered to the dictionary.

The applied template and time are stored in the sidecar, so the dialog opens on it next time.

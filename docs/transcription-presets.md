# Transcription presets

A preset keeps every option of one kind of recording under a name: the engine and model, language, speaker labels and participant profile, dictionary and two-pass mode, destination and layout, the post-processing engine, task and prompt profiles, the note template, and the chapters with their engine and guidance. A language lesson, a team's daily sync and another team's weekly meeting can each have one, and picking it in the **Transcribe audio** dialog sets everything at once. Part of [Transcription](transcription.md).

- [Using a preset in the dialog](#using-a-preset-in-the-dialog)
- [Managing presets](#managing-presets)
- [Presets kept as template files](#presets-kept-as-template-files)

## Using a preset in the dialog

![The Transcribe audio dialog with the Polish lesson preset picked in the Preset row and the Language row below it holding pl, uk](images/transcription-dialog-preset.png)

- Picking a preset sets every row, **More options** included. A second pick keeps nothing of the first. **Default (general settings)** goes back to the settings as they stand.
- A row changed after the pick applies to this run only, and the **Preset** row names what changed. **Update preset** (save icon) stores those changes in the preset.
- **Save as a new preset** (copy icon) stores the dialog's options under a new name. The quickest way to make a preset: set the dialog up once, then save.
- **Edit presets** (gear icon) opens the settings.
- The pick is remembered as the **Default preset**, and every run that offers no pick starts from it: the dialog next time, the run a recording starts on its own, the [queue](transcription.md#transcribing-a-folder), the [transcribe command](command-line.md) without `preset=`, [Transcribe the parts that failed](transcription.md#transcribing-the-parts-that-failed), **Structure transcript with a template** and **Generate chapters from transcript**. A default preset that cannot be applied is left out with a notice saying why, and the run uses the general settings.
- A preset that cannot be applied (for example naming a profile deleted by hand in its text) says why on the row and changes nothing.

What the dialog fits to the note at hand is not counted as a change: with no note open it writes a file, and a note's tag, folder or `note-template` property picks its template (see [Which template a run applies](note-templates.md#which-template-a-run-applies)).

## Managing presets

Presets live in **Settings > Advanced Audio Recorder > Transcription > Presets**: **Default preset** is the one every run starts from, and **Transcription presets** shows how many exist.

![The Presets block with Default preset set to Default (general settings) and the Transcription presets entry showing 1 preset](images/settings-presets.png)

- The list shows each preset's engine, language, speaker labels, task and chapters. **Add profile** creates one holding the current settings.
- A preset's page has a row for every option, grouped as **Recognition**, **Advanced**, **Transcript output**, **LLM post-processing** and **Chapters**. Picking an engine gives the preset that engine's model from the settings. The model rows offer the models listed under **Engines**. **Duplicate profile**, rename and delete are on the page. A copy of a template file preset reads the same file.
- Renaming a participant, dictionary, prompt or chapter profile renames it in every preset. Deleting one leaves those presets with none of that kind.
- A preset holds every option, so changing the general settings does not change it. A preset saved by an earlier version, which named only some options, is completed on load with what its run used then.

![The page of the Polish lesson preset with its Default preset switch on, the Source row set to typed text, and the Recognition block holding Google Gemini as the Transcription engine, gemini-4-hydrogen as the Transcription model, pl, uk as the languages and speaker diarization on](images/settings-preset-page.png)

A preset is stored as text, one `name: value` per line, with the names the [transcribe command](command-line.md) takes. `#` starts a remark. Like a glossary it can be [read from a note](transcription-dictionary.md#profiles-read-from-a-note). Its page then shows the note. Text that does not parse is shown as text with what is wrong.

```text
engine: gemini
model: gemini-4-hydrogen
language: pl, uk
diarize: on
postprocess: on
task: cleanup
cleanup: Language lesson
```

The plugin ships a **Language lesson** preset (Google Gemini, speaker labels, the Language lesson cleanup profile). Set its **Language** to the languages of your lessons.

## Presets kept as template files

A preset can be a **template file**: a note holding both the run's options and the [note template](note-templates.md) its transcript is structured with, edited together so they cannot drift apart. Set **Source** to **Template file** and pick the file in the **Template file** row. **Open template file** opens it. The plugin never writes to the file, reads it again at each run and follows renames and moves.

![The page of the Daily sync preset with the Source row set to Template file and naming Templates/Daily sync.md, the Template file row holding that path, the Open template file row, and the Recognition block shown read-only, where Transcription engine, Language, Speaker diarization and Participant profile say Set by the template file and Transcription model, Translate speech to English and Word-level timestamps say Not in the file: follows the general settings](images/settings-preset-template-file.png)

The `aar` property holds the options, one key each, named as the transcribe command names them. The text below the properties is the note template. Other properties are left alone.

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

- **Options the file leaves out follow the general settings** (a typed preset states every option).
- **Text below the properties structures the transcript**: the run turns on LLM post-processing with the note-template task and applies the file's text. An `aar` key for `postprocess`, `task` or `template` decides instead (`task: summary` summarizes). A file with no text only sets options.
- **The file's template comes first**, before the note's `note-template` property, tags and folders. A template picked in the dialog or with `template=` still wins (see [Which template a run applies](note-templates.md#which-template-a-run-applies)).
- **Values** are written as the command line takes them: `true` is `on`, `[pl, uk]` is `pl, uk`. Unknown keys and refused values are shown on the page. Invalid YAML is reported with line and column, and an `aar` holding a single value instead of keys says so.
- **The page is read-only** and says for each option whether it is _Set by the template file._, _Set by the file's note template._ or _Not in the file: follows the general settings._ **Template variables** checks the file's text like any note template.
- **In the dialog** the **Preset** row names the file and says which options follow the general settings. **Update preset** is off (the options live in the file). **Save as a new preset** saves a typed preset.
- `preset=<name>` on the command line runs it the same way. An option typed beside it wins.

Until a file is picked, the preset keeps its typed options and nothing is stored, so closing the settings returns the page to where it was. Switching **Source** back to **Typed text** keeps the file's options as typed options. The template stays in the file.

# Command line

The Obsidian desktop app takes commands from a terminal, and Advanced Audio Recorder answers one for everything it does: recording, actions on a recording, transcript edits, playback, markers, the transcription queue, the recording panel and marker search. A script can record a meeting, transcribe it into its note, name the speakers, chapter and split it without a click. Not available on mobile, which has no command line.

- [Turning the command line on](#turning-the-command-line-on)
- [One action, three places](#one-action-three-places)
- [How a command is written](#how-a-command-is-written)
- [Which recording a command acts on](#which-recording-a-command-acts-on)
- [What a command answers](#what-a-command-answers)
- [The recorder](#the-recorder)
- [A recording](#a-recording)
- [Transcribing](#transcribing)
- [Speakers, chapters and templates](#speakers-chapters-and-templates)
- [Transcript lines](#transcript-lines)
- [Playback, markers and links](#playback-markers-and-links)
- [Folders and the transcription queue](#folders-and-the-transcription-queue)
- [Search, panel and release notes](#search-panel-and-release-notes)
- [Obsidian's own commands alongside](#obsidians-own-commands-alongside)
- [A meeting from a script](#a-meeting-from-a-script)

## Turning the command line on

The command line is Obsidian's own. The plugin only adds commands. Turn it on under **Settings > General > Command line interface** and register the `obsidian` command as [Obsidian's help](https://obsidian.md/help/cli) describes. Obsidian must be running: commands run inside the app, with its vault, settings and API keys.

A command acts on the vault of the terminal's working directory, else the one active in the app. Name another with `vault=` first:

```bash
obsidian vault=Work advanced-audio-recorder
```

Every command, with a line of help:

```bash
obsidian help
```

## One action, three places

Every action is defined once and offered in the **command palette** (where it can get a hotkey), the **context menu** it belongs to (file, editor, player or folder menu) and the **command line** as `advanced-audio-recorder:<name>`, so the three never drift apart.

| Command line         | Command palette                                  |
| -------------------- | ------------------------------------------------ |
| `toggle-recording`   | Start/stop recording                             |
| `quick-note`         | Start/stop quick note                            |
| `pause`              | Pause/resume recording                           |
| `recording-marker`   | Add marker/chapter at current position           |
| `recording-bookmark` | Add bookmark at current recording position       |
| `recording-chapter`  | Add chapter at current recording position        |
| `device`             | Select audio input device                        |
| `info`               | Audio file info                                  |
| `convert`            | Convert audio format                             |
| `split`              | Split audio into parts                           |
| `cleanup`            | Clean up audio                                   |
| `transcribe`         | Transcribe audio                                 |
| `retry-failed`       | Transcribe the parts that failed                 |
| `speakers`           | Rename speakers                                  |
| `chapters`           | Generate chapters from transcript                |
| `structure`          | Structure transcript with a template             |
| `export-chapters`    | Export chapters and markers                      |
| `delete`             | Delete recording                                 |
| `delete-with-links`  | Delete recording & link to file                  |
| `split-line`         | Split selection into another speaker             |
| `merge-lines`        | Merge selected lines into one                    |
| `play-pause`         | Play/pause playback                              |
| `stop-playback`      | Stop playback                                    |
| `skip-back`          | Skip playback back                               |
| `skip-forward`       | Skip playback forward                            |
| `mute`               | Mute/unmute playback                             |
| `speed-up`           | Increase playback speed                          |
| `slow-down`          | Decrease playback speed                          |
| `previous-chapter`   | Go to previous chapter                           |
| `next-chapter`       | Go to next chapter                               |
| `loop-chapter`       | Repeat current chapter                           |
| `add-bookmark`       | Add bookmark at current playback position        |
| `add-chapter`        | Add chapter at current playback position         |
| `timestamp-link`     | Copy timestamp link at current playback position |
| `transcribe-folder`  | Transcribe every recording in a folder           |
| `markers`            | Search markers and chapters                      |
| `queue`              | Show the transcription queue                     |
| `panel`              | Open the recording panel                         |
| `base`               | Open the recordings base                         |
| `whats-new`          | Show what's new                                  |

Three commands exist only on the command line: `advanced-audio-recorder` alone reports what the recorder is doing and what is playing, `record` starts a recording and `stop` stops it.

In the palette, an action on a recording uses the active audio file, or the recordings the active note embeds or links (the one under the cursor first, otherwise all, in note order). With several, a fuzzy picker asks which. The palette only reads what is in memory, so **Transcribe every recording in a folder** is shown from the settings and lists folders once chosen (and says so when no folder holds a recording).

![The palette's picker for a meeting note that embeds three recordings, with the prompt Choose what to run the command on above the three recording paths, the first one selected](images/command-target-picker.png)

## How a command is written

Obsidian's own syntax: the command, then `name=value` parameters and bare-word flags. Quote values with spaces.

```bash
obsidian advanced-audio-recorder:transcribe file="2026-10-14 Standup" language=de wait
```

- Choices are listed below as `destination=note|file|both|link`. Switches take `on`/`off`. Times are seconds, `m:ss` or `h:mm:ss`. An unaccepted value is refused with the accepted ones, and nothing runs.
- `path=` takes a vault path (leading/trailing slashes and Windows backslashes are fine). `file=` takes what a wikilink takes. A `#heading` or `#t=` moment is dropped, so `file="standup#t=90"` names `standup.webm`.
- `--copy` puts any answer on the clipboard.
- Every command whose action has a dialog also takes `dialog`: it opens that dialog in the app on the named recording and answers at once (not with `all`).

```bash
obsidian advanced-audio-recorder:convert file=standup.webm dialog
```

## Which recording a command acts on

| Parameter           | What it names                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `file=<name>`       | A recording or a note, resolved the way a wikilink is, so `file=standup` finds `Meetings/standup.md`. |
| `path=<vault path>` | A recording or a note by its exact path from the vault root.                                          |
| neither             | The file active in Obsidian.                                                                          |
| `recording=<name>`  | Which recording of the note, when it links several: its name, file name, path or link text.           |
| `all`               | Every recording the note links, one after another.                                                    |
| `note=<name>`       | The note a recording belongs to, when `file` or `path` names the recording itself.                    |

A note stands for the recordings it embeds or links, in order (a property such as `audio: "[[standup.webm]]"` counts as a link at its top). With several, the command lists them and asks for `recording=` or `all`.

The named note matters for commands that write into one: `transcribe` inserts into it, `cleanup` links the cleaned copy there, `delete-with-links` removes links from it. Without `file=`/`path=` the active file is used, and if it is a note, that is the note. A recording named on its own never gets the note that happens to be open: a transcript then goes to a file next to it. A `note=` beside a recording must link it, so a typo cannot write into the wrong note.

## What a command answers

Plain text on standard output, ready for a pipe: what was done, or why nothing was. Several recordings give one line each. What a dialog would show as a notice (e.g. a converted file that already existed) is part of the answer and also a notice in the app.

```text
Idle. A recording started now is saved as WEBM.
Recording.
Nothing is recording.
Transcribed Recordings/standup.webm into Meetings/standup.md.
The transcription queue is empty.
```

A refusal says what to change and runs nothing:

```text
Meetings/standup.md links 2 recordings: Recordings/a.webm, Recordings/b.webm. Name one with recording=<name>, or add all to run on each.
format=pdf is not one of: list, cue, outline.
Transcription is switched off in settings.
```

## The recorder

| Command              | What it does                                                                                      | Parameters                                  |
| -------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| (none)               | Reports what the recorder is doing, the format a recording started now uses, and what is playing. | -                                           |
| `record`             | Starts a recording with the configured input and format.                                          | -                                           |
| `stop`               | Stops the recording in progress and saves it.                                                     | -                                           |
| `toggle-recording`   | Starts a recording, or stops the one in progress.                                                 | -                                           |
| `pause`              | Pauses the recording in progress, or resumes it.                                                  | -                                           |
| `quick-note`         | Starts dictating into the active note, or stops and inserts the text.                             | -                                           |
| `recording-marker`   | Marks the current moment of the recording in progress.                                            | `kind=bookmark\|chapter`, `label=<text>`    |
| `recording-bookmark` | Adds a bookmark at the current moment.                                                            | `label=<text>`                              |
| `recording-chapter`  | Starts a chapter at the current moment.                                                           | `label=<text>`                              |
| `device`             | Lists the audio inputs, the chosen one marked with `*`, or chooses one.                           | `id=<device id>`, `name=<part of its name>` |

- A marker without `label` is numbered as the dialog would. `recording-marker` without `kind` uses the last kind.
- **Saves run in the background**, so `stop` answers once capture ended and the save is queued. With `wait` it answers when the file is written (or why the save failed), which a script that reads the file next needs. The status line counts saves still running, for example after a `stop` without `wait`:

```text
Idle. A recording started now is saved as WEBM. One stopped recording is still being saved.
```

```bash
obsidian advanced-audio-recorder:stop wait
```

- **System audio cannot be started from a terminal.** **Include system audio** or a track whose source is **System audio (this computer)** needs a user action in a focused Obsidian window, so `record` refuses with the reason. Start it from the ribbon, palette or a hotkey. A loopback **input device** has no such limit (see [Recording a call with its remote participants](use-cases/meeting-notes-workflow.md#recording-a-call-with-its-remote-participants)).

## A recording

These take the [target parameters](#which-recording-a-command-acts-on). What the dialog offers is a parameter. Anything not given comes from the settings.

| Command             | What it does                                                                | Parameters                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `info`              | Reports the recording's container, codec, duration, bitrate and channels.   | `format=md\|json`                                                                                                                                              |
| `convert`           | Converts the recording to another format.                                   | `to=<format>`, `channels=source\|mono-mix\|mono-left\|mono-right`, `bitrate=<kbps>`, `source=keep\|delete`, `links=none\|replace\|after`                       |
| `split`             | Splits the recording into parts of a fixed length, or at its chapters.      | `by=duration\|chapters`, `minutes=<1-180>`, `suffix=<suffix>`, `bitrate=<kbps>`, `source=keep\|delete`, `links=none\|replace\|after`                           |
| `cleanup`           | Writes a cleaned-up WAV copy: high-pass, noise gate, leveling.              | `highpass=<20-300>\|on\|off`, `gate=<-80 to -20>\|on\|off`, `level=<0-24>\|on\|off`, `channels=source\|mono-mix\|mono-left\|mono-right`, `source=keep\|delete` |
| `export-chapters`   | Writes the chapters and markers as a list, a cue sheet or an outline.       | `format=list\|cue\|outline`, `print`                                                                                                                           |
| `delete`            | Moves the recording to the trash.                                           | -                                                                                                                                                              |
| `delete-with-links` | Moves the recording to the trash and removes its links from the note named. | -                                                                                                                                                              |

- **Long jobs.** The terminal cannot interrupt a command, so `convert`, `split` (and `transcribe`) show progress in the app in a notice with **Cancel**. A cancelled job leaves the vault as it was and answers `Conversion of Recordings/standup.webm was cancelled in Obsidian.` (or `Split of …`).
- `convert` and `split` refuse a format this device cannot encode. `cleanup` refuses a run that would change nothing. `cleanup source=delete` needs a note that embeds the recording: the cleaned copy replaces those embeds, then the original is trashed (a note that only links it is refused).
- `export-chapters` writes the list or cue sheet next to the recording, or prints it with `print`. The outline (Markdown timecode links) is always printed. Pipe it into `obsidian append`.
- `delete` trashes a recording named on its own. One named through a note is refused (its links would break), use `delete-with-links`, which needs the note (`file=<note>` or `note=` beside `path=`) and keeps timecode links like `[[standup.webm#t=90]]`. Neither asks anything: the answer names the other notes whose links to the recording were left in place.

## Transcribing

```bash
obsidian advanced-audio-recorder:transcribe file=standup
```

The same run the dialog makes, without the dialog. It shows progress in an app notice with **Cancel**, generates the chapters the run is set to, adds its cost to the session total, and answers at once that it started. With `wait` it answers when done, with where the transcript went (and how many parts failed, for `retry-failed`). With `dialog` it opens the dialog instead.

| Parameter                                                                                                                     | What it sets for this run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `language=<codes>`                                                                                                            | The language, `auto`, or several codes separated by commas, such as `pl,uk`. A value the **Language** setting refuses, such as `polish` or `pl uk`, is refused here and in a preset too.                                                                                                                                                                                                                                                                                                                                                                                        |
| `preset=<preset>`                                                                                                             | A [transcription preset](transcription-presets.md) the run starts from. Parameters typed beside it win. Left out, the run starts from the **Default preset**, as the dialog does. `preset=none` uses the general settings. A default preset that cannot be applied is left out and the answer says why. Its profiles apply to this run only. Its note template gives way to the note's own rule ([Which template a run applies](note-templates.md#which-template-a-run-applies)), except for a [template-file preset](transcription-presets.md#presets-kept-as-template-files). |
| `engine=whisper-api\|deepgram\|gemini\|voxtral\|assemblyai\|local-whisper`                                                    | The transcription engine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `model=<id>`                                                                                                                  | The model of the engine the run uses. Refused for an engine with no model to choose.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `destination=note\|file\|both\|link`                                                                                          | Where the transcript goes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `format=json\|srt\|vtt\|txt`                                                                                                  | The format of the transcript file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `task=cleanup\|summary\|custom\|translate\|template`                                                                          | The LLM post-processing task.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `output=note\|separate`                                                                                                       | Where a note template's note goes: into the recording's note, or a note of its own next to the recording, as **Template output** does.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `taskstyle=plain\|dataview\|tasks`                                                                                            | How a tasks part of a note template writes who does it and by when, as **Task style** does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `llm=<engine>`, `chaptersllm=<engine>`, `agentsllm=<engine>`                                                                  | The engine that post-processes, the one that writes chapters, and the one the context agents of a two-pass run call: `openai-compatible`, `anthropic`, `gemini`, `mistral` or `deepseek`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `llmmodel=<id>`, `chaptersmodel=<id>`, `agentsmodel=<id>`                                                                     | The model of each of those engines. An engine keeps one model, so two of these naming the same engine must name the same model.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `diarize`, `toenglish`, `words`, `advanced`, `twopass`, `timestamps`, `links`, `speakers`, `merge`, `postprocess`, `chapters` | The dialog's switches, and the settings' **Translate speech to English**, **Timestamps as player links** and **Merge speaker turns**, each `on` or `off`.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `heading=<text>`, `target=<language>`                                                                                         | The note heading the transcript goes under, and the language the Translate task writes in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `safeguard=<0.5-1>`                                                                                                           | The second-pass length safeguard of a two-pass run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `participants=<profile>`, `dictionary=<profile>`, `guidance=<profile>`                                                        | A profile by name, or `none`. Kept as the next default, as a pick in the dialog is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cleanup=<profile>`, `summary=<profile>`, `translation=<profile>`, `instruction=<profile>`, `template=<profile>`              | The prompt profile of a post-processing task by name, or `none`. `template` is the note template of Structure with a template and wins over the rules of the note, which choose the template when none is typed. Kept as the next default too.                                                                                                                                                                                                                                                                                                                                  |
| `wait`                                                                                                                        | Answer when the run is over.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

- Choices apply to this run only. A profile you pick is kept as the next default, as in the dialog. A missing key or an engine this device cannot run is refused before starting.
- The transcript goes into the named note only (`file=` naming the note, or `note=` beside the recording). With no note named, into a file next to the recording.
- `all` transcribes recordings one after another as if `wait` were given. For many, use [`transcribe-folder`](#folders-and-the-transcription-queue).
- `retry-failed` transcribes only the parts that failed and answers with what it recovered.

## Speakers, chapters and templates

```bash
obsidian advanced-audio-recorder:speakers file=standup
obsidian advanced-audio-recorder:speakers file=standup map="Speaker 1=Ann; Speaker 2=Bob"
```

Without `map`, `speakers` lists the roster and how to rename it:

```text
Speaker 1: Ann
Speaker 2: (no name)
Rename with map="<label>=<name>; <label>=<name>".
```

With `map` it renames exactly as the [rename dialog](transcription-speakers.md#naming-speakers) does, in every transcript of the recording. Unnamed speakers keep their names. A voice [remembered](transcription-speakers.md#recognizing-voices) under a name that `map` or `undo` takes back is forgotten. No new voice is learned: only **Apply** in the dialog teaches one.

| Parameter                   | What it does                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `map="<label>=<name>; ..."` | The names to give, `;` between them.                                                                                   |
| `merge`                     | Confirms giving two speakers one name, which cannot be undone. Without it such a map is refused with what would merge. |
| `broad`                     | Also rewrites notes that carry no timecode link to the recording.                                                      |
| `undo`                      | Reverts the last rename instead.                                                                                       |
| `profile=<profile>`         | The participant profile the names are added to, or `none`. Defaults to the one the recording was transcribed with.     |

```bash
obsidian advanced-audio-recorder:chapters file=standup
```

`chapters` generates chapters as [Generate chapters from transcript](transcription.md#auto-chapters) does. A recording with generated chapters is refused unless `replace` is given. Hand-made markers are always kept. It runs on the **Default preset**, like a transcription. `profile=`, `llm=` and `model=` choose what the dialog's pickers would and are kept as defaults. A preset's own choices are not.

`structure` applies a note template to the existing transcript, as [Structure transcript with a template](note-templates.md#structuring-a-transcript-you-already-have) does, inserting under the transcript heading of the named note:

```bash
obsidian advanced-audio-recorder:structure file=standup template="Daily sync"
```

`template=` names a template (any case, an unknown name is answered with the existing ones). Without it, the template file of the Default preset is used, else the note's template ([Which template a run applies](note-templates.md#which-template-a-run-applies)), else the recording's last, else the selected one. `output=note|separate` chooses where it goes. With no note named it becomes a note of its own. It runs on the **Default preset**, like a transcription, so that preset's engine, model and template file apply. A template-file preset's template is named by the preset's name. A recording without a transcript is told to transcribe first.

## Transcript lines

The [transcript edits](transcription-speakers.md#splitting-a-line-between-speakers) work on lines of a note named by `file=`/`path=`, numbered as the editor numbers them.

| Command       | What it does                                                    | Parameters                                                                                                |
| ------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `split-line`  | Gives words of one line to another speaker, splitting the line. | `line=<n>`, `text=<words>`, `speaker=<name>\|new`, `rest=<name>\|new\|none`, `start=<m:ss>`, `end=<m:ss>` |
| `merge-lines` | Merges consecutive lines into one line of one speaker.          | `line=<n>`, `to=<n>`, `speaker=<name>\|new\|none`, `confirm`                                              |

`text` is the words to move (the whole line without it). Speakers start where the dialog starts: the words go to the first other speaker, the rest keeps its speaker, a merge takes the first line's speaker. Merging more than two lines needs `confirm`. An open note is edited in its editor (undoable, unsaved text included). A closed one on disk. Lines are re-checked before writing, so a concurrent edit is never overwritten: the command answers that the lines changed.

## Playback, markers and links

`play-pause`, `stop-playback`, `skip-back`, `skip-forward`, `mute`, `speed-up`, `slow-down`, `previous-chapter`, `next-chapter` and `loop-chapter` act on what is playing, like their hotkeys, or answer `Nothing is playing in Obsidian.`

| Command          | What it does                                                           | Parameters                  |
| ---------------- | ---------------------------------------------------------------------- | --------------------------- |
| `add-bookmark`   | Adds a bookmark to a recording at a time.                              | `at=<time>`, `label=<text>` |
| `add-chapter`    | Adds a chapter to a recording at a time.                               | `at=<time>`, `label=<text>` |
| `timestamp-link` | Prints a link to a time in a recording, the kind a transcript carries. | `at=<time>`                 |

With a recording named (`file`, `path`, `recording` or `note`), `at` is required and `all` is not accepted (a time belongs to one recording). Without one, they act on what is playing, at its position or at `at`. The printed link resolves from the note the recording was reached through, ready to paste.

## Folders and the transcription queue

```bash
obsidian advanced-audio-recorder:transcribe-folder folder=Recordings/2026 start
obsidian advanced-audio-recorder:queue
```

`transcribe-folder` adds every recording in the folder and subfolders to the [transcription queue](transcription.md#transcribing-a-folder) and says how many. It checks the **Default preset** the queue runs on, not the general settings, before it queues anything. `folder=/` is the whole vault. `start` starts the queue. `queue` reports running, paused or stopped and the count, then one tab-separated line per recording with its state. `start`, `pause`, `clear` and `remove=<vault path>` do what the dialog's buttons do.

## Search, panel and release notes

```bash
obsidian advanced-audio-recorder:markers query=budget kind=chapter
```

`markers` lists markers and chapters of every recording, or those whose label, recording or note contains `query`, one tab-separated line each (link target, time, kind, label, note): `Recordings/standup.webm#t=75	1:15	chapter	Budget`. `kind=bookmark|chapter`, `limit=<n>` and `format=json` narrow and shape it.

`panel` opens the [recording panel](recording-panel.md) in the right sidebar (`Opened the recording panel in Obsidian.`). `base` opens the [recordings base](recordings-base.md) and answers with its path (`Created Recordings/Recordings.base.` the first time, `Opened ...` after that). `whats-new` prints the release notes, or with `since=<version>` only newer ones.

## Obsidian's own commands alongside

- `obsidian commands filter=advanced-audio-recorder` lists the palette commands. `obsidian command id=advanced-audio-recorder:<palette id>` runs one on what is active.
- `obsidian read file=<note>` prints a note the plugin wrote into.
- `obsidian append file=<note> content="..."` adds a printed outline or link to a note.

## A meeting from a script

A note `Meetings/2026-10-14 Standup.md` embeds the meeting recording. This transcribes it into the note, names the speakers, chapters it, appends the chapter outline and splits the recording at its chapters:

```bash
NOTE="2026-10-14 Standup"
obsidian advanced-audio-recorder:transcribe file="$NOTE" diarize=on wait
obsidian advanced-audio-recorder:speakers file="$NOTE" map="Speaker 1=Ann; Speaker 2=Bob"
obsidian advanced-audio-recorder:chapters file="$NOTE"
obsidian append file="$NOTE" content="$(obsidian advanced-audio-recorder:export-chapters file="$NOTE" format=outline)"
obsidian advanced-audio-recorder:split file="$NOTE" by=chapters
```

Each step answers before the next starts, and a step that cannot run says why. More complete scripts (a timed recording, a folder overnight, a moment found with `jq`, a small MP3 to share, a cue sheet, fixing a line without opening the note) are in [Script recordings from the terminal](use-cases/scripting-from-the-terminal.md). The [meeting notes workflow](use-cases/meeting-notes-workflow.md) covers the same meeting in the app.

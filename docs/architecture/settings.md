# Settings

[Architecture](../architecture.md) › Settings

For every individual setting and its default, see the [Settings reference](../settings-reference.md).

## Load and backup

Settings persist to `data.json` in the plugin folder, with a `settings.backup.json` copy beside it. `SettingsFile` (`settings/SettingsFile`) owns both files: `main.ts` holds the settings and never touches the files itself. How the backup is written and read is `utils/jsonBackup`, shared with the recording journal. Its load tells "no settings yet" (first install) from "settings exist but cannot be read" (a transient lock during an update, a truncated file) and protects the stored file in the second case.

```mermaid
flowchart TD
    LOAD([loadSettings]) --> READ[Read data.json]
    READ --> OK{Read succeeded?}
    OK -->|Yes| MERGE[Merge with defaults<br/>+ write backup]
    OK -->|No| EXISTS{data.json exists<br/>on disk?}

    EXISTS -->|No| ASIDE{data.json.bak, or a backup<br/>not known on this device?}
    ASIDE -->|No, no backup| DEFAULTS[New install:<br/>use defaults, saving enabled]
    ASIDE -->|Yes| ASK[Run on defaults, write nothing,<br/>ask once the layout is ready]
    ASIDE -->|No, own backup| RESTORE[Restore from backup,<br/>recreate data.json]
    EXISTS -->|Yes| RETRY[Wait + retry once]

    RETRY --> OK2{Read succeeded?}
    OK2 -->|Yes| MERGE
    OK2 -->|No| BLOCK[Use backup or defaults in memory,<br/>BLOCK saving, show notice,<br/>restart to recover]

    DEFAULTS --> DONE([Session ready])
    ASK --> DONE
    RESTORE --> DONE
    MERGE --> DONE
    BLOCK --> DONE
```

- **A stored file is not a new install.** `mergeSettings` takes `null` for "nothing stored" and an object for anything that was. Only `null` gets the engine `DEFAULT_SETTINGS` names. A stored object without an engine, an empty one included, was written while Whisper API was the default, so it reads as `LEGACY_TRANSCRIPTION_PROVIDER`. The same goes for an engine id no provider claims and for a file that could not be read. A save writes every field, so the engine is explicit from the first save on. Changing the default for new installs is therefore one line in the schema, and the legacy constant never moves.
- **Missing vs. unreadable is decided by an explicit `exists()`**, not by `loadData()`'s result, because some filesystems report a missing file like a failed read. A failed `exists()` counts as "present", so a possibly intact file is never overwritten.
- **The backup is refreshed on every successful load and save.** If `data.json` is missing but the backup exists, settings are restored _and a new `data.json` is written at once_, so the backup is never the only copy. If that write fails, the plugin still loads, the backup is left as it is, and the next load tries again.
- **The files of the folder do not prove whose settings they are.** Whoever made the vault chose them. Since 1.15.1 an install over existing settings renames `data.json` to `data.json.bak` and leaves every other file, so our backup can come with a foreign folder too. The proof is kept outside: writing the backup sets `advanced-audio-recorder-settings-known` in Obsidian's local storage, which belongs to one vault on one device. Without a `data.json`, the backup is restored silently only with that mark and without a `data.json.bak`. Everything else is a question.
- **The question.** Settings carry server addresses, keys and a command to run, and `setAsideSettingsMessage` lists them in the dialog `main.ts` opens. Each value stands in an element of its own, so a value cannot continue the plugin's text. A marked backup is offered before a `data.json.bak`, which an earlier no can have left. Without the mark `data.json.bak` is offered first, because it is the `data.json` an install found and the backup beside it can be behind. `SettingsFile` writes nothing before the answer, not for a save either, so an app closed with the dialog open asks again. A no writes the defaults and keeps the found settings in `data.json.bak`. A yes writes them and removes `data.json.bak`, which can hold keys in plain text. From the moment settings are found until the backup of what was chosen is written, `advanced-audio-recorder-settings-found` is set in local storage. A start that finds it beside a `data.json` that is no JSON, because the app ended or the disk was full during the write, removes that file and asks again. Found settings with a damaged field are turned down with a notice. If they cannot be copied to `data.json.bak`, nothing is saved in that session.
- **The former backup is moved once.** Up to 2.7.0 the backup was `data.json.bak` too. The name cannot tell the two apart, a `data.json` beside it can: only the plugin left both. With a `data.json` and no `settings.backup.json` the file is renamed.
- **A write that fails removes what it cut off.** A full disk leaves `data.json` empty, which the next load would take for a locked file and block saving. So every failed write removes a `data.json` whose text can be read and is no JSON, as long as the backup is whole, and the next load restores from it. A locked file stays.
- **A write is proved by reading `data.json` back.** Obsidian catches a failed write itself and `saveData()` resolves all the same, so its promise says nothing about the disk. The backup is written only after `data.json` was read back whole, and a save that did not reach the disk rejects.
- **An unreadable `data.json` blocks saving.** The session runs on the backup (or defaults), nothing overwrites the possibly newer stored file, and a notice asks for a restart.
- **External changes reload.** `onExternalSettingsChange` (sync, manual edit) reloads settings so a stale copy does not overwrite them on the next save.
- **New settings take effect in one place.** `applySettings` in `main.ts` tells the recorder, quick notes, the banner, open players and the recording panels, after a save here and after an external change alike. Obsidian draws the settings tab again after a reload, whether or not the file could be read, so the plugin does not ask for it. A save here does not redraw it.
- **An external change keeps the text being typed.** `SettingsFile` runs loads and writes one at a time, so a save that falls due during a reload writes the settings that arrived, not the ones they replace. Text or a number typed into the settings tab and not on disk yet, because its save is due or failed, is written into the settings that arrived and then saved, so that field keeps the local text and every other setting takes the synced value. Obsidian draws the tab again after `onExternalSettingsChange`, all but the declared control that has the focus. That is why every text field here is a declared control: a row that draws its own field in a render callback would lose the caret and the text. The control in use keeps showing the replaced value, so the tab draws itself once more after that control is left; half a second after, because a redraw between the press and the release of the click that left it would swallow the click. Obsidian also writes a number field whenever it is left, edited or not, and the tab ignores a number equal to the one the field was drawn with. A recording in progress goes on, as it does after a save here.
- **A failed save is told by whoever can.** A caller that waits for `saveSettings()` gets the rejection and reports it in its own words. Everything else (the settings tab, choices a dialog remembers, profile notes, the banner position) uses `saveSettingsInBackground()`, which never rejects: `settings/BackgroundSave` logs each failure and shows one notice, and the next one only after a save of either kind went through. Edits made while saving is blocked are answered the same way. The change applies to the session whether or not it was written.
- **API keys leave `data.json` after a restart.** See [API keys and the keychain](api-keys.md).

## The settings tab as definitions

Obsidian renders the tab from `getSettingDefinitions()` and owns the DOM around every definition: after each pass it resets each group to exactly the rows it tracks, so anything drawn beside a row is discarded and a removed row comes back. The deprecated `display()` is not implemented, because Obsidian never calls it for a tab that declares its settings (the plugin requires 1.14.4, which renders every shape used).

The tab is described once, as data, in `settingsDefinitions.ts`. That tree _is_ the tab: the framework renders it, indexes every setting for settings search by its name and declared `aliases`, reads and writes values, runs validators and re-evaluates `visible`/`disabled` predicates after every change. Aliases let users find a row by the thing ("microphone" reaches the input device, "speech to text" reaches transcription).

**A control's declaration is its whole value space**: a number's bounds and its grid of `min + n * step`, plus whatever `validate` adds. The framework refuses a change outside it and says why, and checks the stored value once on mount, so a config from an older version or another device is reported, not silently taken. The tab never rewrites a stored value it disagrees with: the value is the user's and works again on the device it came from. Tests check every number control for a bound no grid point reaches.

### Shapes

- **Lists** (`type: 'list'`) hold the saved model ids and the profile catalogues. The framework draws rows, the add affordance (a plus icon in the group header on desktop, moved onto the filter's line by the stylesheet when the list has no heading, a tappable row on mobile), the empty state, and a `search` filter over the collection. A list is where entries are managed, not chosen: which model an engine runs is a dropdown over the saved ids on the engine's page. Adding opens a dialog rather than growing a form. Plain strings use the framework's delete button. Entities with a page of their own are deleted on that page, so the profile catalogues declare no `onDelete`.
- **Pages** (`type: 'page'`) are used at every level. Transcription is a page (forty-odd settings), and each collection is a page inside it: with Deepgram selected and six profiles of each kind, the transcription page shows 40 rows instead of 96. Audio splitting, multi-track recording, the audio player, audio processing and feedback, the cleanup defaults and diagnostics are pages too, since they are set once and then passed over. The main tab keeps inline only what a recording needs before a session: input, output format and where the file goes.
- **Every page entry declares a `displayValue`.** A page with one master switch reports it (transcription, the player). A value behind a switch reports the value (audio splitting says how often it cuts). A page of independent switches reports how many are on, counted from its own rows. The cleanup defaults name their enabled stages.
- **Render callbacks** remain only where no control type fits: the documentation callout, the recording format (options blocked one by one by an async encoder probe), the audio bitrate (options depend on format, sample rate and that probe, hidden for lossless formats), the output summary (derived) and the diagnostics test capture (reports into its row, owns a cleanup). API keys are `secret` controls, rendered by Obsidian as its keychain picker, one per account on its engine's page.
- **A class on every group** lets the stylesheet switch the row divider off (`--setting-items-divider-width`) and draw a line between blocks instead, since a background alone reads as one long list in low-contrast themes. The class also scopes the rules to this tab. A page whose rows are one block declares that group itself.

### Profiles and presets

Every profile of every kind is one entry of a single stored list, `profiles`, carrying its kind. The profile a kind applies is an entry of the `selectedProfileIds` map. A kind is a description in `profileKinds.ts` (its copy, what an entry says about itself, which block shows it), and one builder turns any description into a list of pages, so glossaries, participant rosters, chapter guidance and the post-processing prompts differ only in copy. What a run makes of a body lives in `profileResolution.ts`: a glossary parses terms, a roster parses names, a prompt is the text. Each profile page shows its body across the full row, a switch for whether the Transcribe dialog offers it, and rename and delete. Row control keys carry the profile id, so one page cannot write to another profile.

A **transcription preset** is the one kind shown as a form:

- `transcription/runOptionTables` declares every option a run can be stated with, once, including its label and the rule for what it takes. The command line's parameters, a preset's lines (`transcription/runPreset`) and the rows of its page (`settings/presetForm`, bound through `settings/presetControls`) are built from these tables, and the settings and Transcribe dialog rows read the same labels, so no two surfaces can name one option differently or refuse what another accepts. `transcription/runOptionHelp` declares the sentence under each option's row and when the row is disabled (for example diarization on an engine that cannot label speakers), and the settings and Transcribe dialog read it, so the two cannot describe an option differently. Every profile picker of the dialog is one `addProfilePicker`, which offers None under the kind's own label. Switch words belong to `obsidian/cliArgs`.
- In storage a preset stays text, one line per option. `transcription/presetEdit` keeps the lines consistent: a model follows its engine, jobs on one engine share its model, and a renamed or deleted profile is renamed or dropped in every preset. A preset states its whole run. Loading completes an older preset from the run it made then.
- **Template-file presets** (`settings/presetFile`): the note's `aar` property is read into the preset's lines (so every reader treats it like a typed preset) and its body into `noteTemplate`. `ProfileNoteStore` reads both, again when a preset switches between a note and a template file. A run that picks it gets the body as a transient note template profile `<preset id>#template` via `withPresetTemplate`, which also turns on the template task unless the file or the run states a task. `templateRouting` puts that template before the note's rules, `currentRunOptions` leaves it out of a preset saved from the run, and it is never stored as a selection. The file is never written: its page shows the form read-only.
- Every run starts from the default preset the same way: the dialog opens on it through `settingsWithPreset`, the command line falls back to it in `runWithPreset` when no `preset=` is typed, and the queue, its estimate, `transcribe-folder`, the top-up of failed parts and the chapters it generates again, the structuring of a transcript and the generation of chapters read `settingsWithDefaultPreset`. Chapters keep as defaults only the choices a run changed from where it started (`commitChapterRunSettings`), so a preset's engine never reaches the general settings. Whether the default preset reads is one test, `presetRun`, for all of them. A default preset that does not read is left out everywhere and reported. A command answers through `answerOnDefaultPreset` (the transcribe command through `withPresetProblem` once, around the whole run), so every answer, a refusal included, starts with that report. A preset named on the command line that does not read refuses the run.
- Names are taken in a dialog, because the framework addresses an open page by its name path: rename and delete apply and return to the list.

### Engines and their configuration

Services are declared once in `src/providers/providers.ts`. A provider is one account with one endpoint and key. Some answer several kinds of request (Gemini, OpenAI and Mistral transcribe and post-process, Deepgram only transcribes, Anthropic only writes, the local engine has neither endpoint nor key). Mistral has two catalogues on one account (`voxtral-*` transcribe, `mistral-*` write). Each provider has a page under **Engines** holding its connection and catalogues. The transcription and post-processing blocks only choose which provider does the work. (Before this, a dual-purpose provider had its key on two rows and switching vendors rewrote a shared base URL.)

All engine configuration is written by `applyEngineSettings` (`src/providers/engineSettings.ts`), which never branches on the engine: the fields come from the engine's descriptor, so adding an engine to the registry gives it configuration, catalogue edits and save. Two rules hold for every change: a field the engine does not declare is not written, and catalogue and selection stay consistent (an id outside its own list would be a selection the user cannot see). Loading applies the empty change to every engine so a config from disk meets the same rule. `engineSettingsStore` binds the function to one engine and one way of persisting. The settings tab, the transcribe dialog and the chapters dialog each hold one, so a settings row and a dialog edit are the same write.

### Retirements

`providers/modelRetirements` is the one list of models and operations a vendor shuts down: engine, vendor, id, last day, and what to use instead. The next retirement is one row there. A row applies only while the account's base URL is the vendor's own host (`reachesVendorEndpoint`, the rule that also decides whether a key is required), so Whisper on Groq or a private server never matches. `sections/retirementRows` declares a row per retirement under the picker it concerns, shown by a live `visible` predicate, and the preset page, the Transcribe dialog, the **Engines** status and the run notice (`transcription/retirementNotice`) read the same list and the same sentence.

### Writing values

The framework's default `setControlValue()` writes `plugin.settings[key]` and calls `saveData`, which would flatten the `trackAudioSources` Map to `{}`, skip the per-platform write-back and leave the recording manager and player registrar with stale settings. `AudioRecorderSettingTab` therefore overrides `getControlValue`/`setControlValue` and routes every write through `plugin.saveSettingsInBackground()`:

- text writes are debounced (they fire per keystroke) and flushed in `hide()` and when Obsidian closes.
- per-track sources use `track.<n>.<field>` keys, since they live in a Map.
- two platform-gated switches read their effective value, so a feature synced on from a capable device reads as off where it cannot run, without rewriting what is stored.

Almost nothing re-renders: revealing a setting is a `visible` predicate, and a setting an engine or platform cannot honour is `disabled`. Re-renders remain only where the tree itself changes: the input device list (enumerated asynchronously, compared by content), a list that gained or lost an entry, the recording format (the output summary derives from it), and a newly linked keychain secret. A re-render is `SettingTab.update()`. Leaving the tab is `hide()`, which runs each render row's cleanup.

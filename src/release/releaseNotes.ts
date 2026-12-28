/**
 * What each release changed, in the words it was announced in.
 *
 * The text ships inside the plugin instead of being fetched from the GitHub
 * releases, so a vault opened on a plane, on a phone with no signal, or behind
 * a firewall answers the same as one online, and the dialog never waits on a
 * request only to open empty. What it costs is that a version's entry is
 * written before its tag is pushed, which is where the notes are written
 * anyway.
 *
 * Only the recent versions are kept. An entry no upgrade can still arrive at is
 * bundle weight nobody reads, so the oldest are dropped as new ones are added,
 * the way {@link MAX_SHOWN_VERSIONS} bounds what one dialog shows.
 * @module release/releaseNotes
 */

/**
 * How many versions one dialog shows.
 *
 * A vault left unopened for a year arrives at an upgrade spanning a dozen
 * releases, and the oldest of them describe a plugin the reader never ran. The
 * newest are the ones the dialog exists for, so the rest are left to the
 * release pages.
 */
export const MAX_SHOWN_VERSIONS = 10;

/**
 * The notes of each released version, newest first.
 *
 * The key is the tag, which is what `manifest.json` holds and what the stored
 * "last announced" value is compared against, so the two can never drift apart
 * through a rename. The value is Markdown, rendered by Obsidian's own renderer,
 * and it carries no heading for its own version: the dialog writes that, so a
 * version cannot be titled one thing here and another there.
 */
export const RELEASE_NOTES: Readonly<Record<string, string>> = {
	'2.8.0': `
This release puts names to voices, keeps a recording safe through a crash, and lists every recording in Obsidian Bases. With **Remember voices** on, a person named once in **Rename speakers** is recognized in later recordings, on your device, and the name can already be in the transcript when it is written. Audio now waits in memory for **at most 30 seconds** on desktop, and closing Obsidian in the middle of a recording loses none of it. **WAV recordings from a stereo microphone**, which came out twice as long and slow, are fixed. OpenAI shuts down \`whisper-1\` on February 26, 2027, so new installs start on **Deepgram**, and the plugin warns while you use a model its vendor is retiring.

## New: Speakers recognized by voice

Turn on **Remember voices**, below the **Rename speakers** toggle, and add two files in **Manage remembered voices**: the ONNX Runtime (14 MB) and a voice model (25 MB). You download both from the links there, once per device ([#230](https://github.com/akhmialeuski/advanced-audio-recorder/pull/230)). The feature is off by default.

- **Rename speakers** listens to a few seconds of each speaker and fills in the names it knows, with the similarity beside each. A name already stored or typed is never replaced. **Apply** remembers the voices under the names you gave, also for recordings transcribed long ago.
- **Recognize speakers after transcription**, a second toggle that is off by default, does the same before a new transcript is written, so the names are in the note, the transcript file and the text the LLM reads ([#235](https://github.com/akhmialeuski/advanced-audio-recorder/pull/235)). It needs speaker labels from the engine and teaches nothing by itself: only **Apply** remembers a voice.
- In twelve real meetings it recognized 27 of 31 returning voices and took nobody for somebody else. The similarity it asks for was chosen on the same meetings, so expect somewhat less on yours.
- No audio leaves the device and no sound is stored. A voice is kept as a list of numbers in \`speaker-voices.json\` in the plugin folder. Those numbers identify a person, which makes them biometric data in many countries, so ask the people you record. **Manage remembered voices** forgets one person or everyone.
- An iPhone or iPad needs iOS 26 or later for anything but WAV recordings. The feature has not been tried on a real phone yet.

The guide [Recognize the people in your meetings by voice](https://github.com/akhmialeuski/advanced-audio-recorder/blob/2.8.0/docs/use-cases/recognize-speakers-by-voice.md) shows every step with a screenshot ([#233](https://github.com/akhmialeuski/advanced-audio-recorder/pull/233)).

## New: Recordings in Obsidian Bases

**Open the recordings base**, in the command palette and as \`base\` on the command line, creates \`Recordings.base\` in the save folder and opens it ([#226](https://github.com/akhmialeuski/advanced-audio-recorder/pull/226)). It lists every audio file of the vault with its date, length, transcript, speakers, markers and linked note. A click opens the recording, and the menu of a row has the plugin's actions. Filters, sorting and groups are those of Bases and work on file properties, so the plugin's own columns cannot be sorted or filtered by. The [Recordings base](https://github.com/akhmialeuski/advanced-audio-recorder/blob/2.8.0/docs/recordings-base.md) guide describes the view.

## New: A recording that survives a crash

- On desktop a track is written to disk every 30 seconds and on every pause. Before, up to 50 MB waited in memory, which is about 10 minutes of mono WAV and up to an hour of compressed audio ([#220](https://github.com/akhmialeuski/advanced-audio-recorder/pull/220)). Mobile is unchanged.
- Closing Obsidian while recording writes the last of the audio first, and the next launch offers the recording. Markers dropped during an interrupted recording are not kept.
- The recording journal has a backup copy, and the temporary files are found by their names even when no journal lists them. A recording that another device is still making is left to that device.
- A crash while a split recording was being encoded no longer joins two streams into one broken file.
- Renaming the recording folder during a recording is followed.
- A finished recording is written from its pieces under a temporary name and renamed once it is complete ([#224](https://github.com/akhmialeuski/advanced-audio-recorder/pull/224)). An hour of 48 kHz stereo WAV used to take about 690 MB of memory to save, and by calculation now takes about 23 MB at any length.

## New: Template properties with a type

A part of a note template can say what type its property is, for instance \`property="due" as="date"\` ([#239](https://github.com/akhmialeuski/advanced-audio-recorder/pull/239)). The types are \`text\`, which stays the default, \`number\`, \`checkbox\`, \`list\`, \`date\` and \`datetime\`, so Bases can sort a number and filter by an item of a list. A result that does not fit its type is written as text. Existing templates write the same as before.

## New: Models, languages and shutdown warnings

- A new install starts on **Deepgram**. An existing install keeps its engine ([#219](https://github.com/akhmialeuski/advanced-audio-recorder/pull/219)).
- A **Shutdown notice** stands under a model its vendor is retiring, and a run on a retiring transcription model says so. It covers \`whisper-1\` and OpenAI's speech translation (February 26, 2027), \`voxtral-mini-latest\` (April 30, 2027) and older chat models of OpenAI, Mistral and Google. Whisper on Groq or on your own server is not affected, and no run is blocked.
- The model lists follow the December 2026 catalogues ([#213](https://github.com/akhmialeuski/advanced-audio-recorder/pull/213)). The defaults are now \`claude-opus-5-6\`, \`gemini-helium\` and \`mistral-large-latest\`, and the model you selected stays selected.
- Mistral's public previews are offered: Voxtral Transcribe 3 and 3.1, Mistral 5 Flash and Mistral 5 Nano ([#219](https://github.com/akhmialeuski/advanced-audio-recorder/pull/219), [#229](https://github.com/akhmialeuski/advanced-audio-recorder/pull/229)).
- Several codes in **Language** now reach Deepgram \`nova-3\` and AssemblyAI as well as Gemini ([#222](https://github.com/akhmialeuski/advanced-audio-recorder/pull/222)). On Deepgram such a run is billed at the multilingual rate, $0.0052 a minute where one language costs $0.0043. A language the AssemblyAI flagship lacks is transcribed by \`universal-2\`.

## New: With Obsidian 1.16

These need a newer Obsidian than the plugin does, and an older one works as before.

- Every command is found by other words in English and Russian, such as \`speech to text\` for **Transcribe audio**, from 1.16.2 ([#234](https://github.com/akhmialeuski/advanced-audio-recorder/pull/234)).
- **Maximum tracks**, **Track N position** and **Second-pass length safeguard** are set with minus and plus buttons, from 1.16.2 ([#238](https://github.com/akhmialeuski/advanced-audio-recorder/pull/238)).
- Notices use Obsidian's own buttons from 1.16.2, which lets a phone draw them as its own notifications ([#237](https://github.com/akhmialeuski/advanced-audio-recorder/pull/237)).
- A link to a moment of a recording no longer offers to delete the recording in the properties and in Outgoing links, and **Delete recording & link to file** names the note that holds the link, from 1.16.1 ([#236](https://github.com/akhmialeuski/advanced-audio-recorder/pull/236)).

## Fixed

- A WAV recording from a stereo microphone with voice processing on, which is the default, was twice as long and played at half speed. This was so since 2.1.0, and recordings already saved this way stay as they are ([#227](https://github.com/akhmialeuski/advanced-audio-recorder/pull/227)).
- When the system trash refused a file, the plugin said it was deleted and removed its link from the note. The link now stays with the file, on Obsidian 1.15.1 and later ([#216](https://github.com/akhmialeuski/advanced-audio-recorder/pull/216), [#228](https://github.com/akhmialeuski/advanced-audio-recorder/pull/228)).
- Gemini's rate limit per minute was read as a spent account, so the part was never tried again. LLM steps now also wait out a passing refusal, up to three attempts, where one used to lose the clean-up of a finished transcript ([#217](https://github.com/akhmialeuski/advanced-audio-recorder/pull/217)).
- An LLM answer cut short by a content filter, a full context window or an overloaded service no longer replaces the transcript. The context agents of advanced two-pass transcription no longer fail on OpenAI models that refuse a temperature ([#215](https://github.com/akhmialeuski/advanced-audio-recorder/pull/215)).
- Text typed into the settings is kept when settings arrive by sync at the same moment ([#218](https://github.com/akhmialeuski/advanced-audio-recorder/pull/218)), and a save that failed is reported in a notice ([#214](https://github.com/akhmialeuski/advanced-audio-recorder/pull/214)).
- Settings that Obsidian set aside as \`data.json.bak\` while installing the plugin are no longer restored without a question. The dialog names the server addresses they hold. The plugin's own backup is now \`settings.backup.json\` ([#231](https://github.com/akhmialeuski/advanced-audio-recorder/pull/231)).
- Of two profiles with the same name, a click on the second opened the first. The page of a profile renamed on another device no longer goes blank ([#232](https://github.com/akhmialeuski/advanced-audio-recorder/pull/232)).
- With **Language** on \`auto\`, local whisper.cpp took every recording for English ([#225](https://github.com/akhmialeuski/advanced-audio-recorder/pull/225)). AssemblyAI was sent regional codes it does not have, such as \`en_gb\` ([#222](https://github.com/akhmialeuski/advanced-audio-recorder/pull/222)).
- Turning the plugin off or on redraws the open notes, so no dead player stays in them ([#227](https://github.com/akhmialeuski/advanced-audio-recorder/pull/227)).

## Changed

- **Delete recording** left the file menus where Obsidian has its own **Delete**, which takes the markers and the transcript data along ([#226](https://github.com/akhmialeuski/advanced-audio-recorder/pull/226)). **Delete recording & link to file** stays.
- OpenAI, DeepSeek and the new Mistral models are asked for low reasoning effort in post-processing, so the output limit goes to the answer ([#213](https://github.com/akhmialeuski/advanced-audio-recorder/pull/213), [#215](https://github.com/akhmialeuski/advanced-audio-recorder/pull/215)).
- Chapters and note templates ask the model for an answer in a fixed JSON form where the provider supports it ([#222](https://github.com/akhmialeuski/advanced-audio-recorder/pull/222)).

## Internal

- The plugin now runs in a real Obsidian in tests, on the oldest supported version and on a current one. The first runs found the WAV defect and the dead player ([#227](https://github.com/akhmialeuski/advanced-audio-recorder/pull/227)).
- The test double of Obsidian is compiled against the published typings, the vendor parsers run over the vendors' documented responses, and mutation testing checks the timing maths ([#221](https://github.com/akhmialeuski/advanced-audio-recorder/pull/221), [#225](https://github.com/akhmialeuski/advanced-audio-recorder/pull/225)).
- The logic of the dialogs and of the plugin object moved into modules with tests of their own ([#223](https://github.com/akhmialeuski/advanced-audio-recorder/pull/223)).
- The suite is 11281 tests across 468 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. Existing recordings, transcripts and note templates are unaffected, and your engine and selected models stay as they are. Temporary files that 2.7.0 or older left behind are offered only while the recording journal lists them.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.7.0...2.8.0
`,
	'2.7.0': `
This release lets a note be described once and built the same way every time, and lets one pick set up a whole transcription run. A **note template** is your own Markdown with parts a model fills from the transcript, so every recording of one kind gives a note of the same shape, the plugin writes the Markdown itself, and a template can be applied to a transcript you already have without paying for recognition again. A **transcription preset** keeps every option of a run under a name, so a language lesson and a team meeting are each one pick in the **Transcribe audio** dialog, and every way of starting a run begins from the **Default preset**. A long recording sent to **Google Gemini** is uploaded once and transcribed four parts at a time, and a self-hosted **Whisper API** server that labels speakers can now be used with **Speaker diarization**.

## New: Note templates

The **Structure with a template** task of LLM post-processing writes the note from a note template profile: Markdown with parts, where each part stands where its result goes and its body is the instruction for it ([#197](https://github.com/akhmialeuski/advanced-audio-recorder/pull/197)).

- A part is written as prose, bullets, a numbered list, tasks, decisions, terms, an outline, quotes, a table or a callout. The plugin renders the Markdown itself, so what the model wrote cannot create links or break a table, and a part with nothing to say drops out together with its heading.
- \`{{transcript}}\` places the transcript where the template asks, for instance in a folded callout without timestamps, which covers the template case of [#180](https://github.com/akhmialeuski/advanced-audio-recorder/issues/180). Renaming a speaker, splitting or merging a line and filling in failed parts keep working on a transcript written this way.
- A part can write a property of the note instead of its text, and **Template output** can send the result to a note of its own next to the recording, linked from the recording's note.
- The template a run applies is the one picked for the run, then the one named by the note's \`note-template\` property, then the one set for a tag or a folder of the note, and last the one selected in the settings or the preset. A run without a dialog names the template and what chose it in a notice.
- With the Templater plugin enabled, a template's \`<% %>\` commands run before its parts are read. Templater runs JavaScript from the template, so read a template from someone else before using it.
- **Structure transcript with a template**, in the recording's menus, the command palette and the \`structure\` command, applies a template to a transcript that already exists without transcribing the recording again.
- After a run, the terms a \`terms\` part collected can be added to the dictionary profile. Each term stays off until you pick it.
- The prompts of every post-processing task and of chapters can name facts of the run, such as \`{{title}}\`, \`{{duration}}\` or \`{{participants}}\`. Only the note properties a prompt names reach the provider.
- Five templates ship, none of them selected: Daily sync, Architecture discussion, Lecture, Interview and One-on-one, together with an Action items custom profile.

The [Note templates](https://github.com/akhmialeuski/advanced-audio-recorder/blob/2.7.0/docs/note-templates.md) guide describes the notation and every part format.

## New: Transcription presets

A preset keeps every option of a run under a name: the engine and model, the language, speaker labels and participants, the dictionary, the destination and layout, the post-processing engine, task and prompt profiles, the note template, and the chapters with their engine and guidance ([#189](https://github.com/akhmialeuski/advanced-audio-recorder/pull/189), [#198](https://github.com/akhmialeuski/advanced-audio-recorder/pull/198), [#199](https://github.com/akhmialeuski/advanced-audio-recorder/pull/199)).

- The **Preset** row of the **Transcribe audio** dialog sets every row at once, **More options** included. The row names the options changed since the pick, **Update preset** stores those changes, and **Save as a new preset** stores the dialog as it stands.
- Presets live in a **Presets** block under **Settings > Advanced Audio Recorder > Transcription**. A preset's page is a form with a row for every option, and every kind of profile now offers **Duplicate profile**, which copies the profile whole ([#206](https://github.com/akhmialeuski/advanced-audio-recorder/pull/206)).
- Every run that offers no pick starts from the **Default preset**: the dialog, the run a recording starts on its own, the folder queue, \`transcribe\` and \`chapters\` on the command line, **Transcribe the parts that failed**, **Structure transcript with a template** and **Generate chapters from transcript** ([#204](https://github.com/akhmialeuski/advanced-audio-recorder/pull/204), [#205](https://github.com/akhmialeuski/advanced-audio-recorder/pull/205)). \`preset=none\` runs on the general settings, and a default preset that cannot be applied is left out with a notice saying why.
- A preset can be kept as a **template file**: a note whose \`aar\` property holds the options and whose text is the note template, so the two are edited together ([#202](https://github.com/akhmialeuski/advanced-audio-recorder/pull/202)). The plugin never writes to that file.
- The command line's \`transcribe\` takes \`preset=\` and every option a preset holds.
- A **Language lesson** preset ships with the plugin.

The [Transcription presets](https://github.com/akhmialeuski/advanced-audio-recorder/blob/2.7.0/docs/transcription-presets.md) guide describes them in full.

## New: Long recordings on Google Gemini

A recording is now uploaded to Gemini once, in its own container when that is \`webm\`, \`mp4\` or \`m4a\`, and its ten-minute parts are cut out of that upload and sent four at a time ([#189](https://github.com/akhmialeuski/advanced-audio-recorder/pull/189)). On \`gemini-4-hydrogen\`, a 59-minute lesson took 97 s for $0.76 and a 24-minute one 46 s for $0.23, with no part missing.

- With speaker labels on, each part after the first shares 30 s with the part before it, so the speakers keep the names they had, and the warning that labels may differ between parts is no longer shown for Gemini.
- A part whose timecodes drifted late is moved back when the lines both neighbouring parts heard agree on the drift.
- Each part's answer is limited to 60 output tokens per second of audio, at least 4096, so an answer that loops stops early instead of being billed in full.

## New: Speaker labels from a Whisper API server

The Whisper API engine reaches whatever server its **Base URL** names, and some self-hosted servers label speakers. A new **Endpoint returns speaker labels** row on the engine's page declares that, and **Speaker diarization** can then be turned on for it ([#182](https://github.com/akhmialeuski/advanced-audio-recorder/pull/182), [#181](https://github.com/akhmialeuski/advanced-audio-recorder/issues/181)). A diarized run sends \`diarize=true\`, and when the server answers with no speaker label at all, a notice says so and keeps the transcript. OpenAI's own \`gpt-4o-transcribe-diarize\` is not supported.

## Fixed

- A clean-up, translation or other LLM step whose answer was cut at the output limit no longer replaces the transcript with its first minutes ([#189](https://github.com/akhmialeuski/advanced-audio-recorder/pull/189)). A clean-up of an hour-long lesson on \`deepseek-flash\` used to leave only its first 8:57. Such an answer is now refused, the raw transcript is kept, and the notice says how large the limit has to be. The refused answer was billed, so it still counts in the session total. A new install starts DeepSeek at 64000 output tokens, and a stored limit is kept.
- The **Transcription engine** row named only four of the six engines, and a settings search for "voxtral" or "assemblyai" found nothing. The row and its search terms now follow the list of engines ([#201](https://github.com/akhmialeuski/advanced-audio-recorder/pull/201)).
- A participant profile page left open in the settings could store its old text over the names a speaker rename had just added. A rename now redraws the settings before it saves, as adding terms to a dictionary does ([#207](https://github.com/akhmialeuski/advanced-audio-recorder/pull/207)).

## Changed

- The sentence under each run option and the rule that disables it are now the same in the settings, the **Transcribe audio** dialog, the chapter dialog and a preset's form ([#210](https://github.com/akhmialeuski/advanced-audio-recorder/pull/210)). The **Include speakers** row no longer says it needs speaker diarization while diarization is on.
- The largest guides are split by topic into Transcription, Speakers, Dictionary, Presets, LLM post-processing and Note templates, and the settings reference is rewritten as a reference with refreshed figures ([#200](https://github.com/akhmialeuski/advanced-audio-recorder/pull/200), [#203](https://github.com/akhmialeuski/advanced-audio-recorder/pull/203)).
- Templates are rendered with \`handlebars\` 4.7.10, a new runtime dependency that adds about 0.12 MB to \`main.js\`.

## Internal

- Each shared helper and rule is declared once and asked through its owner: the object check, the per-word timing reader, the rule of a run that writes a template note, the setup of a template pass and the way a route is described ([#207](https://github.com/akhmialeuski/advanced-audio-recorder/pull/207), [#208](https://github.com/akhmialeuski/advanced-audio-recorder/pull/208), [#209](https://github.com/akhmialeuski/advanced-audio-recorder/pull/209), [#211](https://github.com/akhmialeuski/advanced-audio-recorder/pull/211)). Source scans in the test suite refuse a second copy.
- The suite is 9609 tests across 396 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. Existing recordings, the recorder, and the players are unaffected. The shipped templates, the Action items profile and the Language lesson preset are added once and none of them is selected. Going back to an earlier version drops your note templates and presets from \`data.json\` as soon as that version saves its settings, so back up \`data.json\` before a downgrade.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.6.1...2.7.0
`,
	'2.6.1': `
This release fixes a transcript that was lost when its note was open in Reading view. The plugin showed **"Transcript inserted into the note."**, wrote nothing, and skipped the sidecar file that exists to keep a finished transcript, so the paid run was gone. A note in **Reading view** now takes the transcript like a note being edited, and the same holds for the link of a finished recording, a quick note and the chapter outline.

## Fixed

- A transcript inserted into a note open in Reading view reached nothing ([#177](https://github.com/akhmialeuski/advanced-audio-recorder/issues/177)). Obsidian keeps a hidden editor behind Reading view that accepts a write without an error and never saves it to the note. A note you are editing still takes the transcript at the cursor, and a note in Reading view or closed during the run is now written through the vault: under the embed of the recording, or at the end of the note when it has none ([#178](https://github.com/akhmialeuski/advanced-audio-recorder/pull/178)).
- **"Could not insert the transcript into the note"** now means the note could not be written at all, for instance because it was deleted during the run, and the transcript is then saved as a sidecar file as before. The view mode no longer matters.
- The link of a finished recording reaches a note in Reading view, at the end of the note. A note that was closed during the recording takes the link at the remembered line, where earlier versions put it into whichever note was active when the recording was saved.
- A quick note started in a note in Reading view goes to the end of that note, on a line of its own. A dictation started while editing still lands at its place when the note went to Reading view meanwhile. When no note is being edited to take it, the notice says so and the text is copied to the clipboard.
- The Markdown outline of **Export chapters and markers** is inserted into a note in Reading view too.
- The palette actions that work on a cursor or a selection, **Split selection into another speaker**, **Merge selected lines into one** and **Delete recording & link to file**, no longer act on the hidden cursor of a note in Reading view, which could name a link you never pointed at.

## Internal

- Only one module reads the editor of a Markdown view, and it hands the editor out for a view in editing mode alone. A lint rule fails the build on any other read, so a new writer has to deal with Reading view.
- The test double of a Markdown view now keeps its editor in Reading view, as Obsidian does. The old tests modelled Reading view as an editor that refuses the write, which is how the defect passed them.
- The suite is 8223 tests across 344 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. Existing recordings, stored settings, the recorder, and the players are unaffected.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.6.0...2.6.1
`,
	'2.6.0': `
This release adds AssemblyAI as a sixth transcription engine and brings back the merged file of a multi-track recording that Obsidian lost mid-session. **AssemblyAI** transcribes a meeting of up to ten hours as one job, so speaker labels keep one numbering from the first minute to the last, and the recording is uploaded in its own container with nothing decoded first. A crashed microphone and system audio session set to **Single file** is now recovered with the merged \`multitrack\` file a normal stop would have written, instead of two files that each hold one side of the conversation.

## New: The AssemblyAI engine

AssemblyAI can be chosen under **Transcription engine**, with its own page under **Engines** holding the **Base URL**, the **AssemblyAI API key** kept in Obsidian's keychain, and the **Model** ([#173](https://github.com/akhmialeuski/advanced-audio-recorder/pull/173), [#171](https://github.com/akhmialeuski/advanced-audio-recorder/issues/171)).

- A recording of up to ten hours and 2.2 GB goes in one job, the default \`webm\` included. The plugin uploads it, queues the transcript and reads the job's status every three seconds until it completes, within **Request timeout**, so raise that setting above its 10-minute default before transcribing a recording of several hours.
- **Speaker diarization** is supported. AssemblyAI's lettered speakers appear as \`Speaker 1\`, \`Speaker 2\`, and each sentence of the answer becomes one transcript line with its own timecode.
- Per-word timing comes back on every run, so **Word-level timestamps** is shown disabled in the on position and the JSON file output always carries the words.
- The dictionary is sent as keyterms, at most 6 words per phrase and 1000 words in total on \`assemblyai-stt-3-7\`, or 200 on \`universal-2\`. Terms that do not fit are named in a notice.
- The cost estimate prices \`assemblyai-stt-3-7\` at about $0.21 and \`universal-2\` at about $0.15 per audio hour, and adds about $0.02 for speaker labels and $0.05 for keyterms when the run asks for them. A finished run is recorded at the audio duration AssemblyAI reports billing for.
- A status read that fails in passing, on a server error, a rate limit or a dropped connection, is repeated on the same job, so a recording is uploaded and billed once.
- With **Language** empty, the job detects the language on the selected model alone. The flagship covers 32 languages, so name the language or pick \`universal-2\` for a recording in another one.

A new guide, [AssemblyAI API key](https://github.com/akhmialeuski/advanced-audio-recorder/blob/2.6.0/docs/use-cases/assemblyai-api-key.md), walks through getting a key.

## Fixed

- A multi-track recording that Obsidian lost mid-session is recovered the way a normal stop would have saved it ([#172](https://github.com/akhmialeuski/advanced-audio-recorder/pull/172)). With **Single file** selected, recovery writes the merged \`multitrack\` file with the session's output format and track levels and positions, and keeps the raw \`-recovered\` tracks beside it. Earlier versions recovered two separate files and said nothing about the missing mix, so transcribing the embedded track gave a transcript with one speaker. When the mix fails, or a track could not be recovered, a notice says so and each track stays its own file. A mobile session recorded in parts is still recovered as one set of parts per track.

## Internal

- The dictionary of a run is planned against the model of the selected engine. It used the Deepgram model for every engine, which only Deepgram read, so no earlier run was affected.
- An engine's price can depend on what the run asks for, so the estimate and the session total add AssemblyAI's extras from one rule, and the Whisper, Deepgram and AssemblyAI mappers share one reader of the billed audio duration.
- The suite is 8184 tests across 343 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. Existing recordings, stored settings, the recorder, and the players are unaffected, and the other five engines are priced as before. A recovery journal written by an earlier version carries no merge, so a session lost under it is recovered one file per track as before.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.5.2...2.6.0
`,
	'2.5.2': `
This release changes nothing in the plugin you run. It lets the automated source review of the Obsidian community directory finish, which stopped on 2.5.1 with **"The source code review encountered a fatal error"** before it could list a single finding.

## Internal

- The review lints a release from the repository root with its own ESLint configuration. A file of recorded lint exceptions at the root left ESLint with nothing to apply them to, so it stopped, and 422 test, script and build files sat outside every TypeScript project the review looks for. The exceptions now live under \`.config\`, and the tests, the scripts and the build configs each belong to a project ([#169](https://github.com/akhmialeuski/advanced-audio-recorder/pull/169)).
- CI runs the review's lint on every change and fails when it would stop again.
- The suite is 8110 tests across 340 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. The plugin's code is the same as in 2.5.1, so recordings, settings, the recorder, and the players are unaffected.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.5.1...2.5.2
`,
	'2.5.1': `
This release fixes transcription on older Obsidian installers and brings the model lists up to the November 2026 provider catalogues. Transcribing a recording no longer fails with **"Object not disposable"** on an Obsidian installer built on an older Electron, such as Electron 25. New users start on cheaper current models, **gpt-6.1-terra** for OpenAI post-processing and **gemini-4-hydrogen** for Gemini, and saved model lists gain the new models once while keeping the model already chosen. Diarized Deepgram transcription moves to Deepgram's current diarizer.

## Fixed

- Transcription failed with "TypeError: Object not disposable" on runtimes that lack \`Symbol.dispose\` and \`Symbol.asyncDispose\`, such as the Electron 25 of older Obsidian installers ([#164](https://github.com/akhmialeuski/advanced-audio-recorder/issues/164)). The plugin, its encoding worker and its audio engine now provide both symbols before any other code runs, so a resource is released under the same key it was registered with ([#165](https://github.com/akhmialeuski/advanced-audio-recorder/pull/165)).

## Changed

- The model lists follow the provider catalogues of November 2026 ([#167](https://github.com/akhmialeuski/advanced-audio-recorder/pull/167)). OpenAI post-processing suggests \`gpt-6.1-terra\`, Gemini suggests \`gemini-4-hydrogen\` and \`gemini-4-carbon\`, and Anthropic offers \`claude-fable-5-2\` in place of \`claude-fable-5-1\`.
- A new user starts on \`gpt-6.1-terra\` for OpenAI post-processing, half the price of \`gpt-6.1-sol\`, and on \`gemini-4-hydrogen\` for Gemini, which replaces \`gemini-3.8-flash\`, now Google's previous-generation Flash. A model list saved by an earlier version gains the new models once, and the model selected in it stays selected.
- The cost estimate prices every new model, and \`claude-fable-5-2\` is no longer estimated at the dearer Fable 5.1 rate. \`gemini-4-argon\` and \`gemini-4-carbon\` are priced at the rate Google charges from December 1, 2026, so until November 30 their estimate is twice the bill and stays an upper bound.
- Diarized Deepgram transcription asks for Deepgram's current diarizer, the v2 batch diarizer today, instead of the deprecated switch that always used v1. Speaker boundaries can differ from an earlier transcript of the same recording.

## Internal

- Every function in \`src\` is held to a cyclomatic complexity of 8, five parameters and 50 code lines, every file to 500 code lines, and every function to a CRAP score of 8 that combines complexity with coverage. Code older than the gate is recorded and may only shrink, and CI runs the check after the coverage run ([#134](https://github.com/akhmialeuski/advanced-audio-recorder/pull/134)).
- The repository no longer carries a Claude Code hook that only repeated documentation rules held elsewhere ([#166](https://github.com/akhmialeuski/advanced-audio-recorder/pull/166)).
- The suite is 8110 tests across 340 suites.

## Compatibility

Requires Obsidian 1.14.4+, unchanged. Existing recordings, stored settings, the recorder, and the players are unaffected. A saved model selection is kept, and only a new user starts on the new OpenAI and Gemini defaults.

**Full Changelog**: https://github.com/akhmialeuski/advanced-audio-recorder/compare/2.5.0...2.5.1
`,
};

/**
 * Orders two versions the way a reader does, so 2.10.0 comes after 2.9.0.
 *
 * Numeric collation compares each run of digits as a number, which is the
 * whole of what comparing versions needs, so this module parses nothing. The
 * locale is named rather than left to the runtime, because the order the
 * dialog shows must not depend on where the vault is opened. `data.json` is a
 * file a sync conflict or a hand edit can leave holding anything, and a value
 * that is not a version sorts where it sorts instead of throwing on the load
 * path.
 * @param left - The version on the left of the comparison
 * @param right - The version on the right of the comparison
 * @returns A negative number when left is older, positive when it is newer,
 * zero when the two are the same version
 */
function compareVersions(left: string, right: string): number {
	return left.localeCompare(right, 'en', { numeric: true });
}

/**
 * The notes of every version released after the one given, newest first.
 *
 * Each section is headed by its own version, so an upgrade spanning several
 * releases reads as the list of releases it actually was rather than as one
 * undivided text.
 * @param previousVersion - The version whose notes were last announced, empty
 * for everything on record
 * @param notes - The catalogue to read, which a test replaces with a fixture
 * @returns The Markdown to render, empty when nothing newer is on record
 */
export function releaseNotesSince(
	previousVersion: string,
	notes: Readonly<Record<string, string>> = RELEASE_NOTES,
): string {
	return Object.keys(notes)
		.filter((version) => compareVersions(version, previousVersion) > 0)
		.sort((left, right) => compareVersions(right, left))
		.slice(0, MAX_SHOWN_VERSIONS)
		.map((version) => `# ${version}\n${notes[version] ?? ''}`)
		.join('\n\n');
}

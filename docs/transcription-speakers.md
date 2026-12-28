# Speakers in a transcript

How speaker labels get into a transcript, how to turn `Speaker 1` into real names, and how to repair lines the engine attributed wrongly. Part of [Transcription](transcription.md).

- [Speakers and diarization](#speakers-and-diarization)
- [Naming speakers](#naming-speakers)
- [Recognizing voices](#recognizing-voices)
- [Splitting a line between speakers](#splitting-a-line-between-speakers)
- [Merging lines into one](#merging-lines-into-one)

## Speakers and diarization

Turn on **Speaker diarization** and the engine detects the number of speakers and labels each segment (`Speaker 1`, `Speaker 2`, …).

- **Engines:** Deepgram, Google Gemini, Mistral Voxtral and AssemblyAI diarize. The Whisper API does once **Endpoint returns speaker labels** is on for a server that diarizes. For local whisper.cpp and an undeclared Whisper API endpoint the toggle is disabled, and its description says why.
- **The effective state counts.** A stored "on" reads as off on an engine that cannot diarize, so the toggle never promises what it cannot deliver.
- **Without diarization, labels are stripped everywhere**, JSON included, and **Include speakers**, **Merge speaker turns**, **Speaker format** and **Recognize speakers after transcription** are disabled.

![The Transcription block with Deepgram selected and Speaker diarization turned on, above the Translate speech to English, Participant profile, Participant profiles and Word-level timestamps rows](images/settings-transcription-diarization.png)

## Naming speakers

**Rename speakers** replaces engine labels with participant names. Turn it on with the **Rename speakers** toggle under **Transcript output**. The action then appears in the recording's context menu, its embed's editor menu and the command palette.

### What is remembered

Every transcription records in the recording's sidecar (`<recording>.markers.json`, shared with [player markers](audio-player.md#markers-and-chapters)) the outputs it wrote: paths, the templates and heading in effect, detected language, engine model and time. A diarized run also records the speaker roster: each label, its assigned name, where that speaker first talks and talks longest, and the run's participant names. This makes renaming durable:

- **Re-transcribing re-applies your names.** Names are matched by engine label. Engines number speakers per run, so when the detected set changes a notice asks you to check the names. New labels appear unnamed.
- A stored name equal to another speaker's label in the new run is not applied (the two could not be told apart), and the dialog refuses such a name.
- **Renaming or moving** a written note or transcript file inside Obsidian updates the recorded path. A deleted output is skipped and the notice says so.

### The dialog

The roster shows three columns: the engine label, a name field (prefilled with the stored name, clear it to revert) and a **▶ button** that plays where that speaker first talks. A recording without a roster (never diarized, or transcribed before names were stored) must be transcribed once with diarization first.

- **Listening.** The excerpt is the speaker's first uninterrupted turn, at least 4 seconds and at most 15, and the row shows its timecode ("First speaks at 3:41"). Only one plays at a time. ■ stops it. It does not touch the player in the note or the status bar, and stops when the dialog closes. Old rosters without timings have the button disabled.
- **Merging.** Give two labels the same name (`Speaker 3` and `Speaker 5` both `Alex`) to make them one speaker in every output, the way to repair a person the engine split. The dialog confirms first, naming the labels. The merge is stored, so re-transcribing keeps them merged. It cannot be undone in the text: separate names later rename nothing already merged, and only a new transcription brings separate labels back. Naming one speaker after another's label stays refused.
- **Apply** rewrites only the outputs this recording's transcriptions wrote, with the templates in effect at write time (later template changes do not break it). In a note only lines whose timecode link points at this recording change, so another recording's transcript in the same note is untouched. Names can be swapped in one apply and never chain. Each apply also targets the original label, so an output that missed an earlier rewrite is healed by pressing **Apply** again with unchanged fields (nothing is added to history then, unless it confirms names recognized by voice). Outputs are rewritten before the roster is committed.
- **LLM post-processing.** **Clean up** and **Custom** keep labels and timestamps on their lines, so those notes rename normally. **Summary** prepends above an intact transcript. A note whose body was truly restructured has nothing to match. The notice counts such notes (one that already shows the new names is reported as such). If the timecode links were stripped too, turn on **Rename in notes without timecodes** and press **Apply** again to rewrite every matching label in it. The same opt-in applies to any transcript written without timestamp links.
- **Undo last rename** restores the previous names across all outputs (last ten kept), one step per press. Names that a later transcription wrote stay. A merge is the exception: the roster goes back, the merged text stays.
- **An unreadable sidecar** (damaged JSON, sync conflict) is reported, and writes to it pause until you restore or remove it.

![The Merge speakers confirmation, naming the two labels about to share one name and saying that merged lines cannot be told apart again, above its Merge and Cancel buttons](images/dialog-merge-speakers.png)

### Where name suggestions come from

The **Participant profile** picker defaults to **This recording**, whose names live in the sidecar. Picking a profile adds its names to the suggestions, the recording's own first.

- **Transcription seeds it.** The participant profile picked in the Transcribe dialog is stored with the recording, and the rename dialog re-selects it (a deleted profile falls back to **This recording**).
- **Every rename grows it.** A new name is added to the recording's roster and to the picked profile. A note-backed profile gets it on a new line continuing its last list (same bullet, next number, empty checkbox, same callout). If the note is missing, a notice says so.
- **Nothing is removed**, so a recording accumulates everyone named in it. You can create a profile and add names right in the dialog.

![The Participant profile row of the Rename speakers dialog, naming the text last read from a roster note that could not be read](images/dialog-rename-speakers-roster.png)

## Recognizing voices

Name a person once, and **Rename speakers** fills in the name the next time it hears the voice. Turn on **Remember voices** below the **Rename speakers** toggle. It is off by default.

For every step with screenshots, follow [Recognize the people in your meetings by voice](use-cases/recognize-speakers-by-voice.md).

**Set it up once per device.** Open **Manage remembered voices**, download the two files it links in your browser and pick them with **Choose files**: the ONNX Runtime (14 MB) and a voice model (25 MB). A file is accepted only when it is exactly the one this version of the plugin was tested with, whatever it is called. An iPhone or iPad needs iOS 26 or later: earlier versions have no audio decoder that reads a part of a recording, so only WAV recordings can be listened to there, and the dialog says so before you download anything.

**Then name speakers as before.**

1. **Rename speakers** listens to up to three stretches of six seconds per speaker, from the middle of their longest turns, about a second of computing each, and says how far it is. You can type meanwhile.
2. A speaker it recognizes gets the name filled in, with the similarity (1.00 is the same sound). A name already stored or typed is never replaced.
3. Check the names and press **Apply**. The voices of all named speakers are remembered, and a notice names them. This works on recordings transcribed long ago too: open the dialog and press **Apply** with the names they have.

**Or let the transcription do it.** Turn on **Recognize speakers after transcription**, below **Remember voices** and off by default. Every new transcript then has its speakers listened to before it is written, so the names are in the note, the transcript file and the LLM's input from the start, and a notice lists them.

- It needs speaker labels from the engine: without **Speaker diarization** the toggle is disabled. It also needs the two files and at least one remembered person. When one of these is missing or the listening fails, the notice says so and the transcript is written with the usual labels.
- A name you gave to a speaker of the recording always stays. When two speakers sound like one person, only the closer one gets the name, because two speakers under one name cannot be told apart again. A notice names the other one: if the engine split one person in two, merge them in **Rename speakers**.
- A recognized name is a guess until you press **Apply**. Transcribe the recording again before that, and its speakers are listened to anew, because an engine can number them in another order.
- It teaches nothing by itself. Open **Rename speakers** and press **Apply** to remember the voices of the recording, or to correct a wrong name.
- Transcribing only the missing parts of a recording does not listen again.

In both cases:

- **What to expect.** In twelve real meetings, listened to in the stretches the plugin picks, it recognized 27 of 31 returning voices, took nobody for another and left all 35 voices without a name when their own person was not remembered. The similarity it asks for (0.63) was chosen on the same meetings, so expect somewhat less on yours. A voice it is unsure of stays empty. Very short remarks, a poor line and two people under one label are the usual reasons.
- **Correcting.** Apply other names to the same recording and what it taught is replaced. **Undo last rename** forgets the voices learned from it. Both work with **Remember voices** off as well. **Manage remembered voices** forgets one person or everyone, and stays available when the feature is off. Splitting or merging lines moves the stretches it listens to, so press **Apply** again after such a repair. Up to ten samples are kept per person.
- **Privacy.** Listening and comparing happen on your device. No sound is stored, only a list of numbers per voice, in `speaker-voices.json` in the plugin folder, with a copy in `speaker-voices.json.bak` for a write that was cut short. **Forget everyone** deletes both. Obsidian Sync does not carry them, but other ways of copying the whole vault do. The numbers identify a person, which makes them biometric data in many countries: ask the people you record.
- **What it is built on.** [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT) and the ResNet34 speaker model of [WeSpeaker](https://github.com/wenet-e2e/wespeaker), trained on VoxCeleb (CC BY 4.0).

## Splitting a line between speakers

When one transcript line holds words of two people, **Split selection into another speaker** repairs it.

1. Select the other person's words inside one line. The line must start with its timecode link.
2. Right-click and choose **Split selection into another speaker** (also a palette command, so it can take a hotkey).
3. In the dialog set:
    - **Spoken by**: an existing speaker, a participant nobody is named after yet, or **New speaker (Speaker N)**.
    - **Time span**: start and end as `1:23` or `1:23.5`, prefilled from word timings when the JSON transcript has them, otherwise from the line's span shared by text length. Drag the handles on the bar or type. ▶ plays the span, and releasing a handle during playback replays from the new start. A note's last line whose recording cannot be measured has no bar.
    - **Rest of the line spoken by**: only when the selection is mid-line (the line splits in three). Selecting to the end splits in two. Selecting from the start moves the opening words.
4. Press **Split**.

![The Split selection into another speaker dialog for a selection in the middle of Tom's line: the quoted selection, Spoken by set to Maria, the Time span fields 12:48 and 12:56 prefilled from the word timings beside a play button, the bar of the line from 12:41 to 12:59 with its two handles on 12:48 and 12:56, and Rest of the line spoken by set to Tom, above the Split and Cancel buttons](images/dialog-split-transcript-line.png)

What changes:

- **The note**: one line per part, in the transcript's own templates, each with a timecode link. **Ctrl/Cmd+Z** undoes it.
- **Transcript files**: with a JSON transcript, its segments are split at the entered times (keeping word timings) and every file the run wrote (JSON, SRT, VTT, TXT) is rewritten. Without JSON, or when no segment matches the line (hand edits, duplicate lines), only the note changes. The dialog warns first. Translations are never touched. File writes are not undone by the editor.
- **The roster**: a new speaker or unnamed participant gets the next free `Speaker N` label with this selection as first turn, so **Rename speakers** can play and rename it. [Voice recognition](#recognizing-voices) no longer listens to the original speaker there.

The dialog refuses times that leave no time before or after the selection, a line that changed while it was open, and an unreadable sidecar.

## Merging lines into one

When diarization cuts one person's turn into several lines, **Merge selected lines into one** joins consecutive lines into one line of one speaker.

1. Select from anywhere in the first line to anywhere in the last. Only blank lines may lie between them (no headings, your own remarks or another recording's lines). Lines only touched at their very end or start are left out.
2. Right-click and choose **Merge selected lines into one** (offered when the selection spans more than one line, also a palette command).
3. The dialog shows **Lines** and **Merged text**, **Spoken by** (starts as the first line's speaker, same choices as the split, plus **No speaker** for a never-diarized transcript) and the **Time span** with a play button.
4. Press **Merge**. Two lines merge at once. Three or more ask for confirmation first.

![The Merge selected lines into one dialog for three lines shown as Tom, Maria and Tom: the merged text quoted in full, Spoken by set to Tom as the first line's speaker, and the Time span from 12:41 to 12:56 beside a play button, above the Merge and Cancel buttons](images/dialog-merge-transcript-lines.png)

![The Merge 3 lines confirmation, saying that the three transcript lines become one line spoken by Tom at the first line's time, that the other lines' speakers and times are dropped, and that only the note can be undone with the editor, above its Merge and Cancel buttons](images/dialog-merge-transcript-lines-confirm.png)

Changes mirror the split: one note line at the first line's time (undoable), the JSON segments joined into one keeping all word timings and the transcript files rewritten (only when the JSON holds every line's segments without a gap, otherwise the note alone, announced first), and a new speaker added to the roster when picked. Voice recognition listens to the speakers where the edited lines say they talk. It refuses lines that changed while open and an unreadable sidecar.

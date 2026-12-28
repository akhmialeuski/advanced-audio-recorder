# Recognize the people in your meetings by voice

This guide sets up speaker memory: you name the people of one meeting, and in the next one **Rename speakers** fills in their names by itself. It suits any recording where the same people return, such as a weekly team call, a one-on-one or a lesson with the same tutor.

- [Goal](#goal)
- [Prerequisites](#prerequisites)
- [Set it up once](#set-it-up-once)
    - [1. Open the Transcription settings](#1-open-the-transcription-settings)
    - [2. Turn on Remember voices](#2-turn-on-remember-voices)
    - [3. Download the two files](#3-download-the-two-files)
    - [4. Add the files](#4-add-the-files)
- [First meeting: name the speakers](#first-meeting-name-the-speakers)
- [Next meeting: check the names](#next-meeting-check-the-names)
- [Let the transcription write the names](#let-the-transcription-write-the-names)
- [Teach it from meetings you already named](#teach-it-from-meetings-you-already-named)
- [Correct a mistake or forget a voice](#correct-a-mistake-or-forget-a-voice)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)

## Goal

An engine numbers the speakers anew in every recording, so the person who was `Speaker 1` last week can be `Speaker 3` today. With speaker memory on, the plugin listens to each speaker and compares the voice with those you named before. The names it knows are filled in, a new voice stays empty, and you confirm with **Apply**. How the comparison works, and how often it was right in real meetings, is in [Recognizing voices](../transcription-speakers.md#recognizing-voices).

The screenshots below show two short test meetings with synthetic voices and invented names. Alice, Ben and Clara talk in the first one. In the second, Clara and Alice return and David is new.

## Prerequisites

1. **An engine that labels speakers**, with **Speaker diarization** on. Without labels there is nobody to name. See [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization).
2. **A recording transcribed that way**, still in the vault. The plugin listens to the audio file, so a transcript alone is not enough.
3. **On an iPhone or iPad, iOS 26 or later.** Earlier versions can only listen to WAV recordings.

## Set it up once

The files and the remembered voices are kept in the plugin folder, so repeat this setup in every vault and on every device where you want recognition.

### 1. Open the Transcription settings

Open **Settings > Advanced Audio Recorder**, scroll down to **Transcription** and click the row. It opens a page of its own.

![The Audio player, Transcription, and Audio processing and feedback rows of the plugin settings, with the Transcription row highlighted](../images/settings-transcription-row.png)

### 2. Turn on Remember voices

1. Scroll to the end of the **Transcript output** section.
2. Turn on **Rename speakers**. **Remember voices** and **Manage remembered voices** appear below it only while it is on.
3. Turn on **Remember voices**. **Recognize speakers after transcription** appears below it. Leave it off for now: nobody is remembered yet, and [a later step](#let-the-transcription-write-the-names) turns it on.
4. Click the name **Manage remembered voices**. The name is the link, and the row has no separate button.

![The last four rows of Transcript output: Rename speakers and Remember voices turned on, Recognize speakers after transcription turned off, and Manage remembered voices shown as a link](../images/settings-remember-voices.png)

### 3. Download the two files

Recognition needs a runtime and a voice model, about 40 MB together. The plugin does not download them for you. Click **Download** on both rows, and your browser saves the files.

![The Remembered voices dialog before setup: ONNX Runtime and Voice model rows, each with a Download link, the Choose files button, and nobody listed under People](../images/dialog-remembered-voices-files.png)

### 4. Add the files

1. Click **Choose files**.
2. Select both downloaded files at once, or add them one after the other. Their names do not matter.
3. Check that both rows say **Added.**

![The Remembered voices dialog with both files marked Added and nobody listed under People yet](../images/dialog-remembered-voices-ready.png)

A file that is not exactly the expected one is refused, and a notice names it. Download it again if that happens to one of the two.

![A notice saying that Test meeting 1.mp3 is not one of the two files, or its download is incomplete](../images/notice-wrong-voice-file.png)

## First meeting: name the speakers

1. Right-click the recording in the file explorer and choose **Rename speakers**. The action is also in the menu of the recording's embed and in the command palette.

    ![The plugin's part of a recording's context menu, with Rename speakers between Transcribe the parts that failed and Structure transcript with a template](../images/context-menu-rename-speakers.png)

2. The **Remembered voices** row shows that the plugin is listening. You can type names meanwhile.

    ![The Rename speakers dialog while the Remembered voices row says Listening to the speakers, above three speakers without names](../images/dialog-rename-speakers-listening.png)

3. Nobody is remembered yet, so the row ends with **No voice was recognized**. Type a name for each speaker. The **▶** button plays where that speaker first talks.

    ![The Rename speakers dialog of the first meeting with Alice Morgan, Ben Carter and Clara Novak typed in, and the Remembered voices row saying that the applied names are remembered](../images/dialog-rename-speakers-first-meeting.png)

4. Press **Apply**. The names replace the labels in the transcript, and a notice lists the voices that are now remembered.

    ![The note of the first meeting with the names in place of the labels, and a notice saying Voices remembered: Alice Morgan, Ben Carter, Clara Novak](../images/note-voices-remembered.png)

Use the same spelling for a person in every meeting. `Alice` and `Alice Morgan` are two people to the plugin.

## Next meeting: check the names

1. Transcribe the next recording and open **Rename speakers** for it.
2. Wait until the **Remembered voices** row says how many speakers were recognized. Each of them has the name filled in and the similarity below the label, where 1.00 is the same sound.

    ![The Rename speakers dialog of the second meeting: Speaker 1 recognized as Clara Novak with similarity 0.95, Speaker 3 as Alice Morgan with 0.92, and Speaker 2 left empty](../images/dialog-rename-speakers-recognized.png)

3. Check the names. Press **▶** when you are not sure, and overwrite a name that is wrong.
4. Name whoever is new. Here `Speaker 2` is David, whom the plugin has not heard before.
5. Press **Apply**. The new person is remembered, and the others get one more sample.

**Manage remembered voices** now lists everyone. Up to ten samples are kept per person.

![The Remembered voices dialog listing Alice Morgan and Clara Novak with two voice samples each, and Ben Carter and David Stone with one, each with a trash button](../images/dialog-remembered-voices-people.png)

## Let the transcription write the names

Once people are remembered, a new transcript can have their names from the start, without the dialog.

1. Go back to the end of the **Transcript output** section and turn on **Recognize speakers after transcription**. It is disabled when the engine does not label speakers.
2. Transcribe the next recording. The progress says **Listening to the speakers** before the transcript is written.
3. Read the notice. It lists the people recognized, and names a speaker who sounds like someone already named.
4. Open **Rename speakers**, check the names, name whoever is new and press **Apply**. Until then the names are guesses: the plugin learns nothing from them, and transcribing the recording again replaces them.

If the listening fails, a notice says why and the transcript is written with the usual labels.

## Teach it from meetings you already named

You do not have to wait for the next meeting. A recording whose speakers you named before this setup can teach the plugin too:

1. Open **Rename speakers** for that recording. The stored names are already in the fields.
2. Wait for the listening to end and press **Apply** without changing anything.
3. Repeat it for two or three more meetings, so that each person has several samples.

A recording without stored speakers has to be transcribed once more with **Speaker diarization** on.

## Correct a mistake or forget a voice

**A wrong name was applied.** Open **Rename speakers** for the same recording, type the right name and press **Apply**. What the recording taught under the wrong name is replaced.

**The whole rename was a mistake.** Open the dialog again and press **Undo last rename**.

![The Rename speakers dialog of the second meeting after its names were applied, with the Undo last rename button between Apply and Cancel](../images/dialog-rename-speakers-undo.png)

The labels return to the transcript, and the voices learned from this recording are forgotten. Samples from other meetings stay.

![The note of the second meeting after the undo, with Speaker 1 and Speaker 2 back in place of the names](../images/note-voices-undone.png)

**A person should not be remembered.** Open **Manage remembered voices** and click the trash button next to the name. **Forget everyone** deletes all voices after a confirmation. Names already written in transcripts stay in both cases.

## Privacy

- Listening and comparing happen on your device, and no sound is stored.
- The numbers that describe a voice identify a person. In many countries they are biometric data, so ask the people you record.
- They are kept in the plugin folder. Obsidian Sync does not carry them, but a copy of the whole vault does.

The details are in [Recognizing voices](../transcription-speakers.md#recognizing-voices).

## Troubleshooting

- **Remember voices is not in the settings** - turn on **Enable transcription** and then **Rename speakers**. The row appears below it.
- **The dialog says that two files are missing** - add them under **Manage remembered voices**, as in [step 4](#4-add-the-files). A second vault or device needs its own copy.
- **The dialog has no Remembered voices row** - **Remember voices** is off.
- **Recognize speakers after transcription is not in the settings** - turn on **Remember voices**. When the row is there but disabled, the engine does not label speakers: turn on **Speaker diarization**.
- **No speakers are stored for this recording** - it was transcribed without speaker labels. Transcribe it again with **Speaker diarization** on.
- **A known person stays empty** - they spoke too briefly, the line was poor, or the label mixes two people. Type the name and press **Apply**, and this recording becomes another sample.
- **Someone is taken for another person** - overwrite the name before you press **Apply**. If it keeps happening, forget that person and name them again in a recording where they talk clearly.

For other problems, see [Troubleshooting](../troubleshooting.md).

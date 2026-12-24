# Transcribe a language lesson

This guide turns a recorded lesson with a tutor into a transcript where every passage stays in the language it was spoken in and the student's own mistakes stay as they were made. It suits any lesson that moves between the language being learned and a language the student and the tutor share: a Polish lesson with a Ukrainian-speaking tutor, a Spanish lesson explained in English, a German one explained in Russian.

- [Goal](#goal)
- [Prerequisites](#prerequisites)
- [Step-by-step](#step-by-step)
    - [1. Choose Google Gemini](#1-choose-google-gemini)
    - [2. List the languages of the lesson](#2-list-the-languages-of-the-lesson)
    - [3. Turn on speaker labels](#3-turn-on-speaker-labels)
    - [4. Clean up with the Language lesson profile](#4-clean-up-with-the-language-lesson-profile)
    - [5. Record or transcribe the lesson](#5-record-or-transcribe-the-lesson)
    - [6. Keep the setup as a preset](#6-keep-the-setup-as-a-preset)
- [What the transcript looks like](#what-the-transcript-looks-like)
- [Limits](#limits)

## Goal

A lesson recorded with one language set comes back in that language throughout: the passages in the other one are written in the first one's alphabet and lose their meaning. A Ukrainian explanation transcribed as Polish reads as `ale mój hramatek na początku bohater`, which is neither language. Listing both languages and cleaning the transcript with a profile written for lessons keeps each line in its own language and script, and keeps the errors that are the point of reviewing a lesson.

## Prerequisites

1. **A Google Gemini API key**, linked on the Google Gemini page under **Settings > Advanced Audio Recorder > Transcription > Engines**. See [Gemini API key](gemini-api-key.md).
2. **An engine for LLM post-processing**, such as Gemini itself, OpenAI or Anthropic. See [LLM post-processing](../llm-post-processing.md#enabling-it).

## Step-by-step

### 1. Choose Google Gemini

Open **Settings > Advanced Audio Recorder > Transcription** and set **Transcription engine** to **Google Gemini**. It can be told any combination of languages and writes each line in its own. Deepgram `nova-3` does this too for the languages it knows, and AssemblyAI for some pairs: the table in [Several languages in one recording](../transcription.md#several-languages-in-one-recording) compares them.

### 2. List the languages of the lesson

Type every language the lesson holds into **Language**, as ISO codes separated by commas. For a Polish lesson with a Ukrainian-speaking tutor:

```text
pl, uk
```

Add a third code when the lesson regularly uses one, for example `pl, uk, be`. The note under the row confirms that each segment will be written in its own language.

![The Language row with Google Gemini as the transcription engine and pl, uk typed in the field, its note saying that a list of languages makes each segment come back in its own language](../images/settings-transcription-language-list.png)

### 3. Turn on speaker labels

Turn on **Speaker diarization**, so the tutor's lines and the student's lines are told apart. After the first transcription, give the two speakers their names with **Rename speakers**, as [Naming speakers](../transcription-speakers.md#naming-speakers) describes. A **Participant profile** holding the tutor's and your own name offers both names for every later lesson.

### 4. Clean up with the Language lesson profile

Under **LLM post-processing**, turn on **LLM post-processing**, set **Post-processing task** to **Clean up**, and set **Cleanup prompt profile** to **Language lesson**. The plugin ships that profile beside **Default** and leaves it unused until you pick it, and an install that predates it receives it once on the first start after the update.

![LLM post-processing settings with Google Gemini as the post-processing engine, Clean up as the task and Language lesson picked as the cleanup prompt profile](../images/settings-llm-cleanup-language-lesson.png)

The profile tells the model to fix punctuation and clear recognition errors and nothing more: no translation, no respelling of one language in another's alphabet, and no correction of the student's grammar, word choice or word order. When the tutor corrects the student, both versions stay. Its full text is in [Default prompts](../llm-post-processing.md#default-prompts), and it can be edited like any other profile.

### 5. Record or transcribe the lesson

Record the lesson, or right-click an existing recording and choose **Transcribe audio**. The **Language** field of the Transcribe dialog holds the same list and can be changed for one run.

### 6. Keep the setup as a preset

Steps 1 to 4 change the engine, the language, the speaker labels and the cleanup profile, and a recording that is no lesson wants them back. A [transcription preset](../transcription-presets.md) keeps the lesson's options under one name, so the settings can stay on whatever the other recordings need.

Open the Transcribe dialog on a lesson, set it up as above, and press **Save as a new preset** (the copy icon) beside **Preset**. From then on a lesson is one pick in that row, and **Default (general settings)** returns the dialog to your settings. The plugin also ships a **Language lesson** preset with Google Gemini, speaker labels and the Language lesson cleanup profile: open it under **Transcription presets** and set its **Language** row to the languages of your own lessons.

![The Transcribe audio dialog with the Polish lesson preset picked in the Preset row and the Language row below it holding pl, uk](../images/transcription-dialog-preset.png)

The pick is remembered, so the dialog opens on it next time, including when a recording starts its own transcription. Pick **None** after the lesson when the next recording is an ordinary one.

## What the transcript looks like

A lesson that opens in Ukrainian and goes on in Polish comes back with each line in its own language, including a question that switches language halfway:

```text
0:33 - Olga: Możemy od razu po polsku, czy chciałby pan na początku po-українськи щось мені повідомити?
0:39 - Anatol: Можемо і так, і так. Може, давайте одразу я розкажу, що я хочу.
14:27 - Olga: Jest? Dobrze. Andrzej to mój przyjaciel.
```

The JSON transcript file additionally records the language of every segment, as `"language": "uk"` or `"language": "pl"`.

## Limits

- **Not every engine reads the list.** Google Gemini does, and Deepgram `nova-3` when its multilingual mode covers every listed language, as it does Polish and Ukrainian. AssemblyAI does only when its model covers every listed language, and a Polish and Ukrainian lesson is not such a case. Whisper API, local whisper.cpp and the other Deepgram models transcribe the whole lesson in the first language listed, and Mistral Voxtral detects one language for the whole recording.
- **A lesson longer than 10 minutes is transcribed in parts.** Each part is transcribed with the same languages, and the speakers of each part are matched to the part before it on the 30 seconds the two share. Those 30 seconds also show when Gemini's timecodes drifted in a part, and the plugin moves that part back on time. When nobody speaks in that stretch the labels can differ, which renaming the speakers fixes.
- **A language you did not list is tagged with the closest listed one.** Its text is still written in its own script, so list every language the lesson regularly uses.
- **Cleanup cannot recover what recognition lost.** A passage the engine heard in the wrong language is garbled before the model sees it, and the cleanup leaves it as it is rather than guessing what was said.

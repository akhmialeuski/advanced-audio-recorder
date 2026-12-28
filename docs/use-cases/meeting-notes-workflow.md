# Record and summarize a meeting

This workflow records a meeting and gives you, in one note, a **diarized transcript** (each line attributed to a speaker, with a clickable timecode) and an **LLM summary** with action items. It assumes you have read [Getting started](../getting-started.md).

- [Goal](#goal)
- [Recommended setup](#recommended-setup)
- [Recording a call with its remote participants](#recording-a-call-with-its-remote-participants)
- [Steps: run the workflow](#steps-run-the-workflow)
- [Cleanup tips for noisy rooms and large files](#cleanup-tips-for-noisy-rooms-and-large-files)
- [End-to-end checklist](#end-to-end-checklist)
- [Troubleshooting](#troubleshooting)

## Goal

You configure this **once**. After that every meeting is: record, talk, stop, read the summary. Markers dropped during the meeting let you jump back to any agenda item. The result looks like this:

```markdown
![[team-standup.webm]]

## Transcript

[[team-standup.webm#t=0:00]] **Speaker 1** Let's do a quick round of updates.
[[team-standup.webm#t=0:03]] **Speaker 2** I finished the API integration yesterday.

### Summary

#### Key points

- Standup covered current sprint progress.

#### Action items

- [ ] Review the API integration PR.
```

The embed renders as the [enhanced waveform player](../audio-player.md).

## Recommended setup

Everything below is under **Settings > Advanced Audio Recorder > Transcription** unless noted.

### 1. Pick a diarizing engine

Diarization (splitting the transcript by speaker) is what makes a meeting transcript readable. Four engines do it:

| Engine              | Max file | Cost                        | Best for                                                           | Set-up guide                        |
| ------------------- | -------- | --------------------------- | ------------------------------------------------------------------ | ----------------------------------- |
| **Deepgram**        | 2 GB     | Free credit, then pay-as-go | Consistent speaker labels across the whole file                    | [Deepgram](deepgram-api-key.md)     |
| **Google Gemini**   | 2 GB     | Free tier, then paid        | Long recordings and reuse for LLM summarization                    | [Google Gemini](gemini-api-key.md)  |
| **Mistral Voxtral** | 1 GB     | Paid, about $0.003 a minute | Up to three hours in one request (an hour on Transcribe 3 and 3.1) | [Mistral](mistral-api-key.md)       |
| **AssemblyAI**      | 2.2 GB   | Paid, about $0.21 an hour   | Up to ten hours in one job, one speaker numbering                  | [AssemblyAI](assemblyai-api-key.md) |

The **Whisper API** does not diarize through OpenAI or Groq, and **local whisper.cpp** never does. A self-hosted Whisper server that diarizes is the exception: turn on **Endpoint returns speaker labels** on its page (see [Whisper API](../transcription.md#whisper-api-openai-compatible)).

Deepgram and AssemblyAI send the recording whole, and so does Voxtral on `voxtral-mini-latest`, so speaker numbering holds from start to end. Gemini transcribes a recording over **10 minutes** in parts, and Voxtral on a Transcribe 3 or 3.1 model one over an hour. Their speakers are matched on the 30 seconds neighbouring parts share, which fails when nobody speaks there. For a very long meeting, prefer Deepgram or AssemblyAI. See [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization).

1. Set **Transcription engine** to one of the four.
2. Open **Engines**, then that engine's page, and link its **API key** with **Link...** (follow the set-up guide).
3. Leave **Model** on its default (`nova-3`, `gemini-helium`, `voxtral-mini-latest`, `assemblyai-stt-3-7`).

### 2. Enable speaker diarization

Turn on **Enable transcription** and **Speaker diarization** (greyed out until a diarizing engine is selected). The speaker options under **Transcript output** are already set for meetings: **Include speakers** and **Merge speaker turns** on, **Speaker format** `**{speaker}**`.

![Speaker diarization turned on in the Transcription settings, with Deepgram selected as the engine](../images/settings-transcription-diarization.png)

### 3. Choose where the transcript goes

Under **Transcript output > Destination**, **Note and file** suits meetings: the readable transcript goes into the note and a **JSON** file beside the audio keeps speakers and segment timings for later reuse. **Save to file and link it in the note** keeps the note short instead. Other file formats are **.srt**, **.vtt** and **.txt**. Per-word timings reach the file only from Deepgram and AssemblyAI, and from the Whisper API with **Word-level timestamps** on.

The in-note defaults (**Note heading** `## Transcript`, **Include timestamps** and **Timestamps as player links** on) need no change. See [Transcription](../transcription.md#output-where-the-transcript-goes).

### 4. Turn on LLM post-processing with the Summarize task

1. Turn on **LLM post-processing** and set **Post-processing task** to **Summarize**. Its **Default** prompt profile appends the transcript language. Edit it or add your own for a specific structure (for example "decisions, then action items with owners").
2. Pick the **Post-processing engine** (OpenAI, Anthropic, Google Gemini, Mistral or DeepSeek) and set it up under **Engines**. OpenAI, Gemini and Mistral share the key their transcription engine uses. Anthropic ([guide](anthropic-api-key.md)) and DeepSeek have their own.
3. Leave **Max output tokens** at **4096** unless summaries are cut off.

A practical pairing is **Gemini** for both jobs on one key, or **Deepgram** for the transcript plus **OpenAI** or **Anthropic** for the summary. Default models and the other tasks are in [LLM post-processing](../llm-post-processing.md).

To keep every one of these choices together, save them as a [transcription preset](../transcription-presets.md), or as a template file that also shapes the note.

### 5. (Optional) Multiple microphones

With a microphone per participant, turn on **Settings > Multi-track recording**, set **Maximum tracks** (1-8) and a **Track N input** for each. Keep **Output mode** on **Single file**, so the engine sees one timeline and can diarize across it. See [Multi-track recording](../multi-track-recording.md). One good room microphone plus diarization is usually enough.

## Recording a call with its remote participants

On a Zoom, Teams or Meet call, the other participants arrive as **playback** on an output device, so a recording of the microphone alone holds only your side.

**Windows and macOS 14.2+:** turn on **Include system audio** under **Settings > Audio input**. The next recording mixes your microphone and the machine's output into one file, with nothing to install. The row explains itself where the output cannot be captured: Linux, a Mac older than 14.2, an Obsidian installer built on Electron older than 39.6 (in-app updates do not replace Electron, get the current installer from [obsidian.md](https://obsidian.md/download)), or mobile.

On a Mac, before the first call, open **System Settings > Privacy & Security > Screen & System Audio Recording** (**Screen Recording** on macOS 14), turn **Obsidian** on (add it with **+** if it is not listed, since macOS may never prompt), then quit and reopen Obsidian. Without it the recording refuses to start and the notice names this pane. **Settings > Diagnostics > System info** shows the macOS and Electron versions and why the output is refused.

With **multi-track recording** on, the switch stands down: set **Track N source** to **System audio (this computer)** for one track instead. Use that when you need a third microphone, one file per side, or a level correction for the remote side.

**Everywhere else**, or if you prefer, route the output back in as an **input** (marked `(system audio)` in device lists):

- **Windows:** enable **Stereo Mix** (**Sound settings > More sound settings > Recording**, right-click, **Show Disabled Devices**), or install [VB-CABLE](https://vb-audio.com/Cable/) (record **CABLE Output**) or VoiceMeeter, which also lets you keep hearing the call.
- **macOS:** install [BlackHole](https://existential.audio/blackhole/), create a **Multi-Output Device** with your speakers and BlackHole in **Audio MIDI Setup** to keep hearing the call, and record **BlackHole 2ch**. Loopback by Rogue Amoeba does the same.
- **Linux:** record the `Monitor of ...` source PipeWire or PulseAudio already publishes.

Then, under **Multi-track recording** (leave **Include system audio** off):

1. **Enable multi-track recording**, **Maximum tracks** 2.
2. **Track 1 input**: your microphone, processing **Same as global settings** or **Voice**.
3. **Track 2 input**: the loopback input, with **Track 2 processing** set to **Raw**. This matters: echo cancellation treats the far end of a call as your own speaker output and suppresses it.
4. **Output mode**: **Single file**, so diarization covers everyone. Balance the sides with **Track 2 level**.

![Track 1 input set to a microphone with Track 1 processing on Voice, and Track 2 input set to a Stereo Mix loopback marked "(system audio)" with Track 2 processing on Raw](../images/settings-multi-track-processing.png)

**System info** lists any loopback input it found, so you can check the routing before the meeting.

## Steps: run the workflow

1. **Open the note** and place the cursor where the recording should go.
2. **Start recording** with the ribbon microphone or **Start/stop recording**. The status bar shows the level meter and elapsed time.
3. **Mark agenda items.** With **Markers and chapters** on (under **Audio player**), run **Add marker/chapter at current position** at each new topic. They become seek-bar ticks and a jump list. See [Markers and chapters](../audio-player.md#markers-and-chapters).
4. **Pause** with **Pause/resume recording** during a break. The same file continues.
5. **Stop.** The recording is saved and its embed inserted at the cursor.
6. **Transcribe.** It starts by itself with **Transcribe after recording** on. Otherwise run **Transcribe audio**. **Minimize** sends the job to the status bar. Closing the dialog cancels it.
7. **Review the transcript.** Play the recording and click any timestamp to jump there. The [status-bar controls](../audio-player.md#playback-controls-in-the-status-bar) let you pause, skip, or drop a marker without scrolling back.

    ![Status-bar playback controls shown while reviewing a meeting recording, with skip, play or pause, stop, volume, marker, chapter, and the elapsed over total time](../images/status-bar-playback-controls.png)

8. **Name the speakers.** Right-click the recording and choose **Rename speakers**. Each row has a ▶ button that plays where that speaker first talks, so you identify `Speaker 2` by ear. **Apply** rewrites every line in the note and the transcript files, and the names are stored with the recording. For a recurring team, save a **participant profile** and pick it in the Transcribe dialog. See [Naming speakers](../transcription-speakers.md#naming-speakers). To have the names of people you named before filled in by voice, set up [speaker memory](recognize-speakers-by-voice.md).
9. **Read the summary** and action items, written alongside the transcript.

A meeting can also be processed from a script: transcribed, named, chaptered and split. See [A meeting from a script](../command-line.md#a-meeting-from-a-script).

## Cleanup tips for noisy rooms and large files

**Noisy room:** run **Clean up audio** on the recording before transcribing, with the **High-pass filter** (and the **Noise gate** for dead air). It writes a `…-processed.wav` copy and leaves the original alone. The "Interview (two voices)" and "Lecture in a noisy room" settings in [Audio cleanup](../audio-cleanup.md) suit meetings.

**Large file:** most meetings fit the engines' limits whole. Otherwise use **Split audio into parts** ([Splitting recordings](../splitting.md)) or **Convert audio format** to a compressed format ([File operations](../file-operations.md)). For a very long meeting, turn on **Split recordings automatically** beforehand.

## End-to-end checklist

**Once:**

1. **Enable transcription** on, a diarizing **Transcription engine** with its **API key** linked.
2. **Speaker diarization** on.
3. **Destination** = **Note and file**, format **JSON**.
4. **LLM post-processing** on, task **Summarize**, its engine and key set.
5. Optional: **Rename speakers**, **Remember voices**, **Transcribe after recording**, **Markers and chapters**, **Multi-track recording** (Single file), and **Include system audio** for calls (with the macOS permission granted first).

**Per meeting:**

1. Open the note and place the cursor.
2. Start recording.
3. Add a marker at each agenda item.
4. Stop recording.
5. Let it transcribe (automatically, or run **Transcribe audio**).
6. Review the transcript, clicking timecodes to jump.
7. Run **Rename speakers** and name each speaker.
8. Read the summary and action items.

## Troubleshooting

- **Speaker diarization is greyed out** - the engine cannot diarize. Pick one from the table above, or turn on **Endpoint returns speaker labels** for a self-hosted Whisper server that does.
- **Speaker names change partway through a long Gemini or Voxtral transcript** - its parts could not be matched across a silent stretch. Merge the labels with **Rename speakers**, or use Deepgram for long meetings.
- **One person came back as two speakers** - give both rows the same name in **Rename speakers** and confirm the merge. It cannot be undone except by transcribing again.
- **Play buttons in Rename speakers are greyed out** - the roster predates speaker samples. Transcribe again with diarization on.
- **No summary** - check **LLM post-processing**, the **Summarize** task, and the engine's key under **Engines**.
- **Summary cut off** - raise **Max output tokens**. The service names its own maximum if you go too high.
- **Poor accuracy in a noisy room** - [clean up the audio](../audio-cleanup.md) first, or use a better microphone.
- **The job stopped when the dialog closed** - closing cancels. Use **Minimize**.
- **Include system audio refuses to start on a Mac** - grant the Screen & System Audio Recording permission as described [above](#recording-a-call-with-its-remote-participants), or update macOS or the Obsidian installer as the row says. Until then, record through BlackHole.

For System info and Debug mode, see [Troubleshooting](../troubleshooting.md).

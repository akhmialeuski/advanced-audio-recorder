# Record and summarize a meeting

This is an end-to-end workflow that ties several features together: you record a meeting, get back a **diarized transcript** (each speaker labelled) with clickable timecodes, and an **LLM-written summary** with action items - all without leaving Obsidian. It assumes you have read [Getting started](../getting-started.md); everything else you need is linked from here.

- [Goal](#goal)
- [Recommended setup](#recommended-setup)
    - [1. Pick a diarizing engine](#1-pick-a-diarizing-engine)
    - [2. Enable speaker diarization](#2-enable-speaker-diarization)
    - [3. Choose where the transcript goes](#3-choose-where-the-transcript-goes)
    - [4. Turn on LLM post-processing with the Summarize task](#4-turn-on-llm-post-processing-with-the-summarize-task)
    - [5. (Optional) Multiple microphones](#5-optional-multiple-microphones)
- [Recording a call with its remote participants](#recording-a-call-with-its-remote-participants)
- [Steps: run the workflow](#steps-run-the-workflow)
- [Cleanup tips for noisy rooms and large files](#cleanup-tips-for-noisy-rooms-and-large-files)
- [End-to-end checklist](#end-to-end-checklist)
- [Troubleshooting](#troubleshooting)
- [Related guides](#related-guides)

## Goal

By the end of this guide you will be able to:

- **Capture a meeting** straight into your vault with one click.
- **Mark agenda items** as you go, so you can jump back to any topic later.
- Get a **diarized transcript** - every line attributed to a speaker (`Speaker 1`, `Speaker 2`, …) with a clickable timecode.
- Get an **LLM summary** with key points and action items written into the same note.

You configure this **once**. After that, every meeting is: click record > talk > click stop > read the summary.

The end result is one note with the recording, a diarized transcript, and an LLM-written summary, in this order:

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

The `![[team-standup.webm]]` line renders as the [enhanced waveform player](../audio-player.md) once the note is open in Obsidian.

---

## Recommended setup

You only do this part once. All of it lives under **Settings > Advanced Audio Recorder > Transcription** unless noted otherwise.

### 1. Pick a diarizing engine

Diarization (splitting the transcript by speaker) is what makes a meeting transcript readable. Three engines support it:

| Engine              | Diarization | Max file | Cost                        | Best for                                                | Set-up guide                        |
| ------------------- | ----------- | -------- | --------------------------- | ------------------------------------------------------- | ----------------------------------- |
| **Deepgram**        | Yes         | 2 GB     | Free credit, then pay-as-go | Consistent speaker labels across the whole file         | [Deepgram](deepgram-api-key.md)     |
| **Google Gemini**   | Yes         | 2 GB     | Free tier, then paid        | Long recordings and reuse for LLM summarization         | [Google Gemini](gemini-api-key.md)  |
| **Mistral Voxtral** | Yes         | 1 GB     | Paid, about $0.003 a minute | Up to three hours in one request, one speaker numbering | [Mistral](mistral-api-key.md)       |
| **AssemblyAI**      | Yes         | 2.2 GB   | Paid, about $0.21 an hour   | Up to ten hours in one job, one speaker numbering       | [AssemblyAI](assemblyai-api-key.md) |

The **Whisper API** engine does **not** diarize through OpenAI or Groq, and **local whisper.cpp** never does - the **Speaker diarization** toggle is greyed out for them. A self-hosted Whisper server that diarizes is the exception: turn on **Endpoint returns speaker labels** on the Whisper API page and the toggle unlocks (see [Whisper API](../transcription.md#whisper-api-openai-compatible)).

For a multi-hour meeting, Deepgram sends the whole file in one request, so speaker numbering stays consistent end to end. Gemini also accepts up to 2 GB, but a recording longer than **10 minutes** is transcribed in parts and stitched back together, and the speakers of each part are matched to the part before it on the 30 seconds the two share, which fails when nobody speaks in that stretch. Mistral Voxtral also sends the recording whole, up to three hours or 1 GB, so its speaker numbering holds end to end as Deepgram's does. If consistent labels across a very long meeting matter most, prefer Deepgram, Voxtral, or AssemblyAI. See [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization) for the full behavior.

1. Set **Transcription engine** to **Deepgram**, **Google Gemini**, **Mistral Voxtral**, or **AssemblyAI**.
2. Open **Engines**, then that engine's page, and link the **API key** for it with **Link...**, which stores it in Obsidian's keychain (follow the linked guide above).
3. Leave **Model** on its default (`nova-3` for Deepgram, `gemini-4-hydrogen` for Gemini, `voxtral-mini-latest` for Voxtral, `assemblyai-stt-3-7` for AssemblyAI) unless you have a reason to change it.

### 2. Enable speaker diarization

1. Turn on **Enable transcription** at the top of the section.
2. Turn on **Speaker diarization**. With a non-diarizing engine selected, this toggle is disabled and greyed out - switch the engine first.

When diarization is on, several speaker-related options unlock further down in the **Transcript output** area:

| Option                  | Default         | What it does                                                     |
| ----------------------- | --------------- | ---------------------------------------------------------------- |
| **Include speakers**    | On              | Writes a speaker label on each line.                             |
| **Merge speaker turns** | On              | Combines consecutive lines from the same speaker into one block. |
| **Speaker format**      | `**{speaker}**` | The template that renders each label (bold by default).          |

![Speaker diarization turned on in the Transcription settings, with Deepgram selected as the engine](../images/settings-transcription-diarization.png)

### 3. Choose where the transcript goes

A meeting note benefits from having both the readable transcript **in the note** and a machine-readable sidecar **file** you can reuse. Under **Transcript output > Destination**, pick one of:

| Destination                              | What you get                                                       |
| ---------------------------------------- | ------------------------------------------------------------------ |
| **Insert into note**                     | The transcript is written into the active note only.               |
| **Save to file**                         | A sidecar file next to the audio only; nothing in the note.        |
| **Note and file**                        | Both - the readable transcript in the note **and** a sidecar file. |
| **Save to file and link it in the note** | A sidecar file, with a link to it inserted in the note.            |

For meetings, **Note and file** is the most useful: you read the transcript inline, and you keep a structured sidecar (default **JSON**, which preserves speaker labels and the segment timings) for search or later reuse. Choose **Save to file and link it in the note** instead if you want to keep the note short and link out to the transcript.

When the destination is anything other than note-only, a **File format** option appears: **JSON** (default - full data including speakers and timings), **SubRip .srt**, **WebVTT .vtt**, or **Plain text .txt**. Keep **JSON** for meetings so nothing is lost. Per-word timings reach that file only where the engine returns them: Deepgram and AssemblyAI do on every run, the Whisper API does when **Word-level timestamps** is on, and Gemini, Mistral Voxtral, and local whisper.cpp never do.

The in-note formatting defaults are already tuned for meetings:

| Setting                        | Default         | Effect                                                     |
| ------------------------------ | --------------- | ---------------------------------------------------------- |
| **Note heading**               | `## Transcript` | The heading the transcript is inserted under.              |
| **Include timestamps**         | On              | Prefixes each line with a timecode.                        |
| **Timestamps as player links** | On              | Makes each timecode clickable to seek the embedded player. |
| **Include speakers**           | On              | Shows the speaker label (diarization must be on).          |

See [Transcription](../transcription.md) for the complete output reference, and [Settings reference](../settings-reference.md) for every field and template.

### 4. Turn on LLM post-processing with the Summarize task

This is what turns a wall of transcript text into a usable summary with action items. In the **LLM post-processing** subsection (inside Transcription):

1. Turn on **LLM post-processing**.
2. Set **Post-processing task** to **Summarize**. (The other tasks are **Clean up**, which fixes punctuation and formatting, **Translate**, which rewrites the transcript in the language named in **Translate into**, and **Custom**, which sends your own instruction verbatim.)
3. Each task carries its own catalogue of named prompt profiles. The **Summarize** catalogue ships with a **Default** profile and has the transcript language appended automatically - edit that profile, or add one of your own, if you want a specific structure (for example, "list decisions, then action items with owners").
4. Pick its **Post-processing engine**: **OpenAI**, **Anthropic (Claude)**, **Google Gemini**, **Mistral**, or **DeepSeek**, and set that service up on its page under **Engines**.
5. Confirm the **API key**. The plugin shares keys where the same vendor does both jobs:
    - **OpenAI** LLM reuses the **OpenAI API key** the Whisper API engine reads.
    - **Gemini** LLM reuses your **Google Gemini API key**.
    - **Mistral** LLM reuses the **Mistral API key** the Voxtral engine reads.
    - **Anthropic (Claude)** has its **own** dedicated key - see [Anthropic / Claude](anthropic-api-key.md).
    - **DeepSeek** has its **own** dedicated key, entered on the **DeepSeek** page.
6. Leave **Max output tokens** at its default of **4096** (range 512-200000) unless your summaries are getting cut off, in which case raise it.

Each provider starts on its own default model:

- **OpenAI** runs `gpt-6.1-terra` by default.
- **Anthropic** runs `claude-opus-5-5` by default.
- **Gemini** runs `gemini-4-hydrogen` by default.
- **Mistral** runs `mistral-medium-latest` by default.
- **DeepSeek** runs `deepseek-flash` by default.

Each account keeps its own **Base URL**, so switching the engine reads that account's field rather than rewriting a shared one, and a custom URL you typed for a gateway survives every switch.

A practical pairing: use **Gemini** for both transcription and the summary so one key covers everything, or **Deepgram** for the diarized transcript plus **OpenAI** or **Anthropic** for the summary. See [LLM post-processing](../llm-post-processing.md) for the full reference.

### 5. (Optional) Multiple microphones

If everyone in the room has their own microphone, or you want a clean track per participant, enable multi-track capture under **Settings > Advanced Audio Recorder > Multi-track recording**:

- Turn on **Enable multi-track recording**.
- Set **Maximum tracks** (1-8, default 2) and assign an **Track N input** to each microphone.
- Choose an **Output mode**: **Single file** (all mics mixed into one file - simplest to transcribe and diarize) or **Multiple files** (one file per track).

For a transcribe-and-diarize workflow, **Single file** is usually the right choice: the engine sees one timeline and can diarize across it. Multi-file output gives you per-speaker isolation but you would transcribe each file separately. See [Multi-track recording](../multi-track-recording.md) for the details.

> Multi-track is optional. A single good room or lapel microphone, plus diarization, already produces a per-speaker transcript.

---

## Recording a call with its remote participants

Everything above assumes the meeting is in the room with you. A Zoom, Teams or Meet call is different: your microphone carries your voice, and every other participant arrives as **playback**, on an output device. The plugin records input devices, so a call recorded with nothing else configured holds one side of the conversation.

On **Windows** and on **macOS** the plugin can capture the system output directly, and the shortest way to ask for it is the **Include system audio** switch under **Settings > Advanced Audio Recorder > Audio input**. Turn it on and the next recording holds two tracks - your microphone as the rows beside the switch describe it, and the call - mixed into one file. There is nothing to install and nothing else to set: the second track has no device to pick, no filtering to choose and no place in the mix to set, which is what makes it one switch rather than a page. It is off on mobile, which cannot open two captures at once, and where the build cannot be granted the output the row says so itself and names the reason, which is Linux, a Mac older than macOS 14.2, or an Obsidian installer built on an Electron older than 39.6.

A Mac needs two things the first time. macOS hands its output only to an app you allowed to record it, so before the first call open **System Settings > Privacy & Security > Screen & System Audio Recording** (**Screen Recording** on macOS 14), turn **Obsidian** on, then quit and reopen Obsidian, since macOS reads that answer only when an app starts. Do not wait for macOS to ask: it may never show a prompt for this capture, and Obsidian may be missing from the list, in which case add it with the **+** button below the list. Without it the recording does not start, and the notice says which pane to open, rather than the session recording a silent track. The second thing is a recent enough installer: the capture needs macOS 14.2 or later and an Obsidian installer built on Electron 39.6 or later. Obsidian's in-app updates do not replace Electron, so an install that has been updating itself for years can still run an old one, and the remedy is the current installer from [obsidian.md](https://obsidian.md/download). **Settings > Diagnostics > System info** shows both the macOS and the Electron version, and the reason the output is refused when it is.

Turning on multi-track recording hands those answers back to you, and the switch stands down for it: set **Track N source** to **System audio (this computer)** for the track that records the machine's own output, and its device dropdown disappears because such a track names no device. Go that way when two mixed tracks are not what the meeting needs - a third microphone in the room, one file per side, or a level correction on the remote participants.

Everywhere else, which is Linux and a Mac below those versions, and on Windows or macOS if you prefer it, route that output back into the machine as an **input** and record it on a second track. Any such input appears in the device dropdowns like a microphone, marked `(system audio)`.

**Windows.** Some Realtek drivers already publish **Stereo Mix**. It is disabled by default: open **Sound settings > More sound settings > Recording**, right-click in the list, choose **Show Disabled Devices**, then enable it. Many newer laptops do not ship it at all, in which case install [VB-CABLE](https://vb-audio.com/Cable/) or VoiceMeeter, both free. Note the naming: with VB-CABLE, applications play into **CABLE Input** and the recorder captures **CABLE Output**. Plain VB-CABLE also takes the audio away from your speakers while it is routed, so you stop hearing the call; VoiceMeeter exists precisely to route and monitor at the same time and is worth the extra ten minutes for a call you have to take part in.

**macOS.** On a Mac below macOS 14.2, or where you would rather not grant the recording permission, install [BlackHole](https://existential.audio/blackhole/) (free). To hear the call while recording it, open **Audio MIDI Setup**, create a **Multi-Output Device** containing both your normal output and BlackHole, and select that as the system output. Record from **BlackHole 2ch**. Loopback by Rogue Amoeba does the same with a friendlier interface.

**Linux.** Nothing to install. PipeWire and PulseAudio publish a `Monitor of ...` source for every output, and it is already in the device list.

With the routing in place, configure the session under **Settings > Advanced Audio Recorder > Multi-track recording**. A loopback input is an input device like any other, so the **Include system audio** switch has nothing to do with this route and stays off:

1. Turn on **Enable multi-track recording** and set **Maximum tracks** to 2.
2. Leave **Track 1 source** on **Input device** and set **Track 1 input** to your microphone.
3. For track 2, either set **Track 2 source** to **System audio (this computer)** on Windows or on a Mac that can be granted it, or leave it on **Input device** and set **Track 2 input** to the loopback input.
4. On the loopback-input route, set **Track 2 processing** to **Raw**. This is the step that decides whether the recording is usable: the browser's echo cancellation treats the far end of a call as this machine's own speaker output and suppresses it, so a loopback track captured with the default filtering fades in and out or goes quiet altogether. Leave **Track 1 processing** on **Same as global settings** or set it to **Voice**, since your own microphone does want that filtering.
5. Leave **Output mode** on **Single file**, so both sides land on one timeline and the transcription engine can diarize across everyone.
6. If the remote side comes in louder or quieter than your own voice, correct it with **Track 2 level** rather than at the operating system.

![Track 1 input set to a microphone with Track 1 processing on Voice, and Track 2 input set to a Stereo Mix loopback marked "(system audio)" with Track 2 processing on Raw](../images/settings-multi-track-processing.png)

From there the workflow is the one above: record, and the diarized transcript plus the LLM summary cover both sides of the call. The **System info** report (**Settings > Diagnostics**) lists any loopback input it found, which is the quickest way to confirm the routing before a meeting rather than after it.

---

## Steps: run the workflow

Once the setup above is done, each meeting is fast.

1. **Open the note** where you want the meeting captured, and place the cursor where the audio embed should go.
2. **Start recording.** Click the **microphone icon** in the left ribbon, or run **Start/stop recording** from the command palette. The ribbon icon and status bar show the live state, with an input-level meter and elapsed-time/size stats (configured under **Audio processing & feedback**).

3. **Mark agenda items as you go.** If **Markers and chapters** is enabled (under **Audio player** - this toggle appears only once **Enhanced audio player** is turned on), run **Add marker/chapter at current position** from the command palette each time the meeting moves to a new topic. These markers become seek-bar ticks and a jump list in the player, so you can return to any agenda item in one click later. See [Markers and chapters](../audio-player.md#markers-and-chapters).
4. **Pause if needed.** Run **Pause/resume recording** during a break; resume to continue the same file without losing progress.
5. **Stop and save.** Click the ribbon icon again (or run **Start/stop recording**). The status bar walks through the save stages (Saving > Flushing buffers > Assembling audio > Writing file > Cleaning up > Saved), and an audio embed link is inserted at your cursor.
6. **Let it transcribe.**
    - If you turned on **Transcribe after recording**, transcription starts automatically as soon as the file is saved.
    - Otherwise, with the audio file active, run **Transcribe audio** from the command palette.

    A progress dialog appears with a progress bar, an elapsed timer, **Cancel**, and **Minimize**. Click **Minimize** to send the job to the status bar and keep working in your vault; click the status bar entry to reopen the dialog. Closing the dialog cancels the job.

7. **Review the diarized transcript.** When transcription finishes, the transcript is written under the **Note heading** (`## Transcript` by default). Each line is attributed to a speaker and prefixed with a clickable timecode - click any timecode to seek the embedded player to that moment:

    ```markdown
    ## Transcript

    [[team-standup.webm#t=0:00]] **Speaker 1** Let's do a quick round of updates.
    [[team-standup.webm#t=0:03]] **Speaker 2** I finished the API integration yesterday.
    ```

    Start the recording playing and then click any later timestamp to jump playback straight to that line, so you can skim the transcript and drop into the audio wherever something needs a second listen. While it plays, the **status-bar playback controls** appear at the bottom-right of the window, letting you pause, skip 10 seconds either way, stop, adjust volume, or drop a marker or chapter without scrolling back to the embed. The controls dismiss when you stop playback. See [Playback controls in the status bar](../audio-player.md#playback-controls-in-the-status-bar).

    ![Status-bar playback controls shown while reviewing a meeting recording, with skip, play or pause, stop, volume, marker, chapter, and the elapsed over total time](../images/status-bar-playback-controls.png)

8. **Put real names on the speakers.** With **Rename speakers** enabled (Settings > Transcription), right-click the recording and choose **Rename speakers**. Each speaker is one row: its label, a name field, and a **▶ button that plays where that speaker first talks** - so you identify `Speaker 2` by listening rather than by remembering, which matters because the dialog is covering the transcript. Press ▶ to hear the opening turn, ■ (the same button) to stop, type the name, and press **Apply**: every line in the note and in the transcript files is rewritten, and re-transcribing this recording later re-applies the names automatically.

    The names are stored **with the recording**, so the next time you open the dialog they are suggested back to you. To carry a recurring team across meetings, create a **participant profile** in the dialog once and pick it under **Participant profile** in the Transcribe dialog - the roster is then written into each recording it transcribes, and any new name you apply is added to both the recording and the profile. See [Naming speakers](../transcription-speakers.md#naming-speakers).

9. **Read the summary and action items.** Because **LLM post-processing** is on with the **Summarize** task, the LLM-written summary is produced alongside the transcript. Read the key points and action items, then assign owners or copy them into your task tracker.

Every step after the recording has a terminal command too, so a meeting can also be processed by a script: transcribed into its note, its speakers named, chaptered and split. See [A meeting from a script](../command-line.md#a-meeting-from-a-script).

---

## Cleanup tips for noisy rooms and large files

A meeting recorded in a noisy room or over a long session can need a little preparation before (or instead of) transcription.

**Noisy rooms - clean the audio first.** If the room has constant hum, HVAC noise, or low-level chatter, run **Clean up audio** on the saved recording before transcribing. Right-click the audio in the File Explorer, an embed link, or the player, choose **Clean up audio**, and enable the **High-pass filter** (and the **Noise gate** for dead air). A cleaner signal usually improves both diarization and transcription accuracy. The cleanup writes a new `…-processed.wav` copy and never touches the original. See [Audio cleanup](../audio-cleanup.md) for the stages, defaults, and recommended settings (the "Interview (two voices)" and "Lecture in a noisy room" presets there fit meetings well).

**Large files - convert or split if needed.** Both Deepgram and Gemini accept up to **2 GB**, so most meetings fit whole. If a recording is still too large, or you want to clean it up first but it exceeds the cleanup size cap, split it into parts and process each part:

- Use **Split audio into parts** from the right-click menu to break a long recording into fixed-duration parts. WAV splits losslessly. See [Splitting recordings](../splitting.md).
- Use **Convert audio format** to re-encode to a smaller, compressed container before transcribing. See [File operations](../file-operations.md).

> Tip: turn on **Split recordings automatically** (under **Audio splitting**) before a very long meeting so the recording is broken into parts as it is captured, rather than after the fact.

---

## End-to-end checklist

Use this once to confirm your setup, then just record.

**One-time setup**

1. Settings > Transcription > **Enable transcription** = On.
2. **Transcription engine** = Deepgram, Google Gemini, Mistral Voxtral, or AssemblyAI, with a valid **API key** on its page under **Engines**.
3. **Speaker diarization** = On.
4. **Transcript output > Destination** = **Note and file** (File format **JSON**).
5. **LLM post-processing** = On, **Post-processing task** = **Summarize**, its **Post-processing engine** chosen, and that engine's **API key** confirmed under **Engines**.
6. (Optional) **Rename speakers** = On, to replace `Speaker 1` with real names afterwards (with a play button per speaker so you can tell who is who).
7. (Optional) **Transcribe after recording** = On for hands-off transcription.
8. (Optional) **Audio player > Enhanced audio player** = On, then **Markers and chapters** = On (this toggle appears only after the enhanced player is enabled), to mark agenda items.
9. (Optional) **Multi-track recording** = On (Single file) if you use several microphones.
10. (Optional) **Audio input > Include system audio** = On to record the remote side of a call, on Windows or on macOS 14.2 or later. On a Mac, allow Obsidian under **System Settings > Privacy & Security > Screen & System Audio Recording** first, adding it with the **+** button if it is not listed, and reopen Obsidian.

**Per meeting**

1. Open the note and place the cursor.
2. Start recording (ribbon icon or **Start/stop recording**).
3. Add a marker at each agenda item (**Add marker/chapter at current position**).
4. Stop recording (saves and inserts the embed).
5. Transcription runs (auto, or run **Transcribe audio**).
6. Review the diarized transcript and click timecodes to jump.
7. Run **Rename speakers**, play each speaker's sample, and give them real names.
8. Read the LLM summary and action items.

---

## Troubleshooting

- **The Speaker diarization toggle is greyed out** - the selected engine cannot diarize. Switch **Transcription engine** to **Deepgram**, **Google Gemini**, **Mistral Voxtral**, or **AssemblyAI**, or, for a self-hosted Whisper server that diarizes, turn on **Endpoint returns speaker labels** on the Whisper API page.
- **Speaker names change partway through a long Gemini transcript** - Gemini transcribes a recording longer than 10 minutes in parts and the plugin matches their speakers on the 30 seconds neighbouring parts share. A stretch nobody speaks in leaves nothing to match on, so merge the labels with **Rename speakers**, or use **Deepgram** for a long meeting.
- **One person came back as two speakers** - diarization split them across labels (a changed microphone position, a long pause, a phone joining). In **Rename speakers**, type the same name into both rows and confirm the merge: their lines become one speaker everywhere. Do it before anyone edits the note, since merged lines read identically afterwards and only a new transcription can separate them again.
- **The play buttons in Rename speakers are greyed out** - that recording's roster predates speaker samples. Transcribe it once more with **Speaker diarization** on and the samples appear.
- **No summary appeared** - confirm **LLM post-processing** is on, **Post-processing task** is **Summarize**, and the chosen engine's **API key** is set on its page under **Engines** (the OpenAI, Gemini, and Mistral accounts are shared with transcription, while Anthropic and DeepSeek keep their own).
- **The summary is cut off** - raise **Max output tokens** (default 4096), up to whatever your model allows; the service refuses a larger budget and names its own maximum.
- **Transcription accuracy is poor in a noisy room** - run [Clean up audio](../audio-cleanup.md) first, or move to a better microphone.
- **The transcription dialog closed and the job stopped** - closing the dialog cancels the job. Use **Minimize** to keep it running in the status bar.
- **On a Mac, a recording with Include system audio does not start and the notice names Screen & System Audio Recording** - macOS has not allowed Obsidian to record its output. Turn **Obsidian** on under **System Settings > Privacy & Security > Screen & System Audio Recording** (**Screen Recording** on macOS 14), adding it with the **+** button if it is not listed, quit and reopen Obsidian, and start the recording again.
- **On a Mac, Include system audio says it needs macOS 14.2 or an Electron 39.6 installer** - the row names which of the two is short. Update macOS, or download and run the current installer from [obsidian.md](https://obsidian.md/download), since Obsidian's own updates do not replace Electron. Until then, record the call through BlackHole as described in [Recording a call with its remote participants](#recording-a-call-with-its-remote-participants).

For diagnostics, the **System info** report, and verbose **Debug mode**, see [Troubleshooting](../troubleshooting.md).

---

## Related guides

- [Transcription](../transcription.md) - engines, diarization, output formats, and destinations.
- [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization) - how speaker labels are produced and formatted.
- [LLM post-processing](../llm-post-processing.md) - clean up or summarize transcripts with an LLM.
- [Deepgram](deepgram-api-key.md) and [Google Gemini](gemini-api-key.md) - get a diarizing-engine API key.
- [Anthropic / Claude](anthropic-api-key.md) - get an LLM key for the summary task.
- [Multi-track recording](../multi-track-recording.md) - record several microphones at once.
- [Enhanced audio player](../audio-player.md) and [Markers and chapters](../audio-player.md#markers-and-chapters) - navigate the recording.
- [Audio cleanup](../audio-cleanup.md) - clean up a noisy room recording before transcribing.
- [File operations](../file-operations.md) and [Splitting recordings](../splitting.md) - convert or split large files.
- [Settings reference](../settings-reference.md) - every setting, option, and default.

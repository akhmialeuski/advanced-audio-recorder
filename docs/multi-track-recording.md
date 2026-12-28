# Multi-track recording

**Multi-track recording** captures from up to **eight input devices at the same time** in a single recording session. Every track is its own recorder running at the format and bitrate you have configured; they all start, pause, resume, and stop together. When you stop, the plugin either **mixes** every track into one file or saves **one file per track**, depending on the output mode you pick. This feature is **desktop-only**: capturing several input devices at once needs access the mobile app does not provide, so the phone records a single track instead.

- [What it is and when to use it](#what-it-is-and-when-to-use-it)
- [Setup](#setup)
- [Output modes](#output-modes)
    - [Single file (mixed)](#single-file-mixed)
    - [Placing a track in the mix](#placing-a-track-in-the-mix)
    - [Multiple files (one per track)](#multiple-files-one-per-track)
    - [File naming in Multiple files mode](#file-naming-in-multiple-files-mode)
- [Behavior](#behavior)
- [Memory notes for merged output](#memory-notes-for-merged-output)
- [Interaction with automatic splitting](#interaction-with-automatic-splitting)
- [Related settings](#related-settings)

---

## What it is and when to use it

Normal recording captures a single input device. Multi-track recording lets you assign a **separate microphone or input device to each track** and record them all into one session. The tracks share one timeline, so they stay in sync.

Use it when:

- You are recording an **interview with two microphones** - one per speaker - and want each voice cleanly captured, either kept on separate files or mixed into one.
- You run a **panel or podcast** where several people each have their own mic.
- You want to capture **a mic plus a second input** (for example a second person's headset) without an external mixer.
- You want **per-track files you can edit independently** afterward (lower one voice, clean up one channel, transcribe one speaker).

If you only ever record from one device, leave multi-track off - single-device recording is the default and needs no setup. See [Recording](recording.md) for the basics.

If all you want beside your microphone is **this computer's own output**, so a call arrives with its remote participants, there is a shorter way than this page: the **Include system audio** switch under [Audio input](settings-reference.md#audio-input) records exactly those two tracks and mixes them into one file, with nothing else to configure. Come here when its fixed answers are not the ones you want - a third track, one file per track, or a level correction on the remote side - since turning multi-track on hands every one of those answers back to you and the switch stands down.

> **Desktop only.** Multi-track recording runs only in the Obsidian desktop app; the mobile app records a single track from its default microphone. See [Mobile support](mobile-support.md).

---

## Setup

Multi-track recording is configured under **Settings > Advanced Audio Recorder > Multi-track recording**. The track controls only appear once the feature is enabled.

1. Open **Settings > Advanced Audio Recorder** and scroll to the **Multi-track recording** heading.
2. Turn on **Enable multi-track recording**. (Default: **Off**.) The track options below appear.
3. Set **Maximum tracks** with the minus and plus buttons (a number field before Obsidian 1.16.2) - the number of simultaneous tracks, from **1 to 8** (default **2**). Use only what you need; each extra track is another live recorder.
4. Choose the **Output mode**: **Single file** (all tracks mixed into one) or **Multiple files** (one file per track). Default is **Single file**.
5. Choose a **Track N source**. **Input device** is the default and records a microphone or line input. **System audio (this computer)** records the machine's own output, so the other participants of a call reach the recording without any virtual device. Electron grants that on Windows, and on macOS 14.2 or later in an Obsidian installer built on Electron 39.6 or later; the row names the reason where it cannot. On a Mac, allow **Obsidian** under **System Settings > Privacy & Security > Screen & System Audio Recording** (**Screen Recording** on macOS 14) once, adding it with the **+** button if it is not listed, then quit and reopen Obsidian. A system-audio track names no device, so its input, channel and processing rows disappear. One session can capture the system output once: set a second track to it and the multi-track entry carries a warning, and a recording started anyway is refused naming the surplus tracks.
6. For each track left on **Input device**, assign a **Track N input** - pick the input device from the dropdown. There is one dropdown per track, numbered up to the **Maximum tracks** value. The device list auto-populates and refreshes as devices are connected or disconnected.
7. Optionally set **Track N channels** - the channel layout for that track's capture, bound to the track's device: keep the device layout (default), **Mono (mix all channels)**, **Mono (left channel)**, or **Mono (right channel)**. Because the choice is per track, a microphone that arrives hard-panned through a dual-input audio interface can be reduced to mono while a genuine stereo source on another track (for example a system-loopback device) keeps both channels. The selector is disabled when the track has no device yet, its device reports a mono-only input, or the selected device has been disconnected. The saved choice is retained and becomes available again after reconnecting a capable device. See [Recording in mono](recording.md#recording-in-mono) for how each mode sounds.
8. Optionally set **Track N processing** - the browser filtering that track is captured with, overriding the three session-wide toggles under **Audio processing & feedback**. `Same as global settings` is the default and leaves the behaviour these toggles have always had. `Voice` turns noise suppression, echo cancellation and automatic gain control all on, which is what a microphone in a room wants. `Raw` turns all three off, which is what a system-loopback input, a line input or an already-processed headset wants. The distinction matters most when one session holds both kinds: echo cancellation treats the far end of a call arriving on a loopback input as this machine's own speaker output and suppresses it, so a meeting recorded with the global default loses the remote participants. The selector is disabled when the track has no device yet, and absent altogether on a system-audio track, whose capture is granted by the host and passes through none of these filters.

![Multi-track recording settings with the enable toggle on, the Maximum tracks minus and plus buttons, the Output mode and Match track levels rows, and the Track 1 source and Track 1 input dropdowns](images/settings-multi-track.png)

![Track 1 input set to a microphone with Track 1 processing on Voice, and Track 2 input set to a Stereo Mix loopback marked "(system audio)" with Track 2 processing on Raw](images/settings-multi-track-processing.png)

Once configured, start recording exactly as you normally do - the **microphone ribbon icon** or the **Start/stop recording** command. All assigned tracks begin together. See [Recording](recording.md) for the recording workflow, status bar, and save behavior.

> **Tip:** You can assign the **same device** to more than one track. The plugin keeps the files from colliding (see [File naming in Multiple files mode](#file-naming-in-multiple-files-mode)), though recording the same source twice rarely adds anything.

---

## Output modes

The **Output mode** dropdown decides what happens when you stop the session.

| Mode               | What you get                                  | Best for                                                                 |
| ------------------ | --------------------------------------------- | ------------------------------------------------------------------------ |
| **Single file**    | All tracks **mixed down** into one audio file | A finished recording you just want to listen to or transcribe as a whole |
| **Multiple files** | **One file per track**, kept separate         | Editing, cleaning, or transcribing each source independently             |

### Single file (mixed)

Every track is combined into a single mixed file at your configured [format](formats.md) and bitrate. The merged file names no device, since it holds them all, and with the default [file name template](recording.md#naming-recordings) is written as `<file prefix>-multitrack-<timestamp>.<ext>`, for example `recording-multitrack-2026-09-18T09-12-44-031Z.webm`. Mono inputs are duplicated into both channels; the output is mono only when every input is mono, and stereo otherwise. Tracks reduced to mono by their **Track N channels** setting count as mono inputs here - give every track a mono mode and the merged file is mono too. The mix runs **after** you stop recording, so a longer session takes a moment to assemble (the status bar shows the [save progress](recording.md#save-progress-in-the-status-bar)). One embed link is inserted into your note.

Because the tracks are mixed only once at stop, **merged output cannot be auto-split** - see [Interaction with automatic splitting](#interaction-with-automatic-splitting). For very long mixed sessions, mind the [memory notes](#memory-notes-for-merged-output) below.

![Output mode set to Single file, with the Match track levels toggle below it turned off](images/settings-multi-track-single.png)

### Placing a track in the mix

A laptop microphone beside a proper interface is many decibels quieter, and a mix that just sums them buries one participant behind the other. Three controls decide how each track lands in the combined file. They appear only in **Single file** mode, because **Multiple files** never mixes and keeps every track exactly as it was captured.

- **Track N level** raises or lowers that track before it is summed, from **-24 to +24 dB** in whole decibels (default **0**, the track as captured). Six decibels down is half the amplitude.
- **Track N position** places the track between **-1** (fully left) and **1** (fully right), default **0** (centre), on a grid of **0.25**, so the nine positions run -1, -0.75 and so on up to 1. It is set with minus and plus buttons. Before Obsidian 1.16.2 it is a number field, which refuses a value off the grid with a message naming the step. A track placed off centre makes the combined file **stereo** even when every input is mono, which is what lets two mono microphones sit one to each side.
- **Match track levels** brings every track to a common level before summing, so a quiet participant is not lost behind a loud one. It is **off by default**: it is a judgement about the recording rather than a property of it, and a session combined twice has to come out the same both times. A track that is only noise - a muted microphone, someone who never spoke - is left alone rather than amplified into audibility.

All three are snapshotted when recording starts, alongside the devices and the channel layouts, so editing them mid-session takes effect on the **next** recording and a session interrupted by a crash is rebuilt with the placement it was recorded under.

The mix is **scaled rather than clipped**. Earlier versions cut every sample that landed past full scale, which flattened the loudest moments and left the quiet ones alone - the definition of distortion. The mixer now measures the tracks first and scales the whole file by one factor, so two people talking at once costs level rather than fidelity. A mix that never approached full scale is written exactly as captured, because the measuring pass sums the tracks the way the mix will write them and reads the peak off that sum rather than adding up the tracks' separate peaks.

**Match track levels** is the one exception. Each track's correction is known only once every track has been measured, so by then the sum that was measured is no longer the sum that will be written, and the scale falls back to the separate peaks. That bound can never clip, but it can leave a mix quieter than it needed to be when the tracks peak at different moments.

### Multiple files (one per track)

Each track is saved as its **own separate file** - no mixing happens. You get one file per track, each at your configured format and bitrate, and a link to **each** part file is inserted into the note when the recording stops. This mode keeps memory low (nothing is decoded for a mixdown) and is the recommended choice for long multi-track sessions.

### File naming in Multiple files mode

In **Multiple files** mode, each track's file is named from the **source device name** by default, so you can tell the tracks apart at a glance. With the default [file name template](recording.md#naming-recordings) the name is built as:

```text
<file prefix>-<source name>-<timestamp>.<ext>
```

- **`<file prefix>`** is the **File prefix** setting (default `recording`). See [File operations](file-operations.md).
- **`<source name>`** is the input device's label with non-alphanumeric characters stripped (for example `Built-in Microphone` becomes `BuiltinMicrophone`). If the device label cannot be resolved, the track falls back to a generic name.
- **`<timestamp>`** is the session timestamp shared by every track in the recording.
- **`<ext>`** is the recording format's extension.

When **two tracks use the same device**, their source names would be identical and the files would collide. To prevent that, the plugin **appends the track number** to disambiguate them - for example `recording-BuiltinMicrophone-1-...` and `recording-BuiltinMicrophone-2-...`. The suffix is only added to the tracks that actually clash; uniquely named tracks keep their plain source name. A custom template that leaves out both `{{source}}` and `{{track}}` names every track alike, and the plugin numbers the later ones the same way.

> **There is no toggle for this.** Using the source/device name (with the track number appended to disambiguate) is the **default and only** behavior in the current version. You do not need to enable anything, and there is no "use source names" setting in the UI.

---

## Behavior

- **Each track is its own recorder.** Every track runs an independent recorder on its assigned stream, using the **same [recording format](formats.md) and [bitrate](settings-reference.md#output-format)** you have configured. There is no per-track format or bitrate; the **channel layout is per track** (see **Track N channels** above). The global [Recording channels](settings-reference.md#audio-input) setting does not apply to multi-track sessions.
- **All tracks start and stop together.** Starting the session starts every track at once; stopping stops them all. **Pause/resume** and **markers/chapters** apply to the whole session, across every track, on one shared timeline.
- **Recording stats sum across tracks.** The live size shown in the status bar is the **total across all tracks and parts**, so a multi-track session grows faster on disk than a single-track one. See [Recording feedback](recording.md#live-feedback).
- **Same device on several tracks is allowed.** Files are kept from colliding by the track-number suffix described above.
- **Format and mode are locked for the session.** The output format and output mode are snapshotted when recording starts; changing them in settings mid-recording takes effect on the **next** session, not the current one.
- **A track whose input disappears ends there.** Pulling out one interface costs that one track. Its file ends at the disconnection, a notice names the track so it is clear which one is short, and every other track keeps recording. Losing the last live input stops the session and saves what it has. See [Losing the input device](recording.md#losing-the-input-device).

---

## Memory notes for merged output

How much memory mixing tracks into a **Single file** takes depends on the format: a WAV mix goes from disk to disk, and a compressed one is decoded in memory. This only matters in **Single file** mode - **Multiple files** mode never mixes and stays low on memory.

| Merged session               | How it is mixed                                                             | Memory footprint                                  |
| ---------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| **WAV tracks > mixed WAV**   | Mixed from disk to disk in small fixed-size windows                         | **A few tens of megabytes per track**, any length |
| **Compressed merged output** | Decoded through the Web Audio engine (each track fully decoded into memory) | Roughly **1.2 GB per hour-long stereo track**     |

- **WAV > WAV merges are cheap.** Because WAV tracks are already raw PCM on disk, they are mixed straight from disk in small windows. The mix is written to disk as it is made, so peak memory is one temporary segment (30 seconds of audio, 50 MB at most) and one window per track, regardless of how long the recording is.
- **Mismatched sample rates no longer force the expensive route.** Tracks captured at different rates - one interface at 44100 and another at 48000 is the ordinary case - are resampled into the fastest rate present as they are read, so the whole session no longer goes through a full decode over a difference of ten percent. The combined file is written at the fastest rate, so no track is decimated to suit another.
- **Compressed merges are still expensive.** A compressed merged output must be decoded through the Web Audio engine, which loads **every track into memory** - about **1.2 GB per hour-long stereo track**.
- **The tracks are read twice.** The streaming mix measures the tracks in one pass and combines them in a second, which is what lets it scale the file instead of clipping it and lets **Match track levels** know how loud each track actually is. The cost is a second sequential read of the segments already on disk; memory does not move.
- **For very long compressed sessions, prefer `Multiple files` or WAV.** Either switch to **Multiple files** output (no mixdown at all) or record to **[WAV](formats.md)** so the cheap streaming mix is used. Both keep memory bounded for hour-plus sessions.

---

## Interaction with automatic splitting

**Merged multi-track output is not automatically split.** When **Single file** mode is active with more than one track and **Split recordings automatically** is also enabled, auto-split is skipped for that session: the plugin shows the notice **"Auto-split is skipped: this session's tracks are mixed into one file."** and saves **one merged file** instead of parts. The tracks are mixed only once at stop, which is incompatible with writing parts during recording.

Auto-split **does** work in these cases:

- **Multiple files** mode - each track's file can still be split into parts as it records, because no mixdown is involved.
- A single-track session (one stream), which behaves like a normal recording.

For everything about splitting - automatic and manual, part naming, WAV vs compressed precision - see [Splitting](splitting.md).

---

## Related settings

All multi-track controls live under **Settings > Advanced Audio Recorder > Multi-track recording**.

| Setting                          | Description                                                                                                                                  | Default                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| **Enable multi-track recording** | Record from multiple input devices at the same time. Reveals the options below.                                                              | Off                     |
| **Maximum tracks**               | Number of simultaneous tracks (1-8).                                                                                                         | 2                       |
| **Output mode**                  | `Single file` mixes all tracks into one file. `Multiple files` saves one file per track.                                                     | Single file             |
| **Track N source**               | What the track records: an input device, or this computer's own output. System audio is granted on Windows and on macOS 14.2 or later.       | Input device            |
| **Track N input**                | Input device assigned to each track. One dropdown per track, up to **Maximum tracks**.                                                       | -                       |
| **Track N channels**             | Channel layout for that track's capture: device layout, mono mix, or one picked channel. Disabled without a device or for mono-only devices. | Same as input device    |
| **Track N processing**           | Browser filtering for that track's capture: follow the global toggles, `Voice`, or `Raw`. Disabled without a device, hidden on system audio. | Same as global settings |
| **Match track levels**           | Bring the tracks to a common level before combining them. Single file mode only.                                                             | Off                     |
| **Track N level**                | Level applied to that track in the combined file, in decibels (-24 to +24). Single file mode only.                                           | 0                       |
| **Track N position**             | Where that track sits in the combined file: -1 fully left, 0 centre, 1 fully right. Single file mode only.                                   | 0                       |

Settings that also shape multi-track output:

- **Include system audio**, under [Audio input](settings-reference.md#audio-input), is the two-track pairing named at the top of this page. It applies only while multi-track recording is off, and the switch is disabled while it is on.
- **Recording format** and **Audio bitrate** apply to **every** track - see [Formats](formats.md) and the [Settings reference](settings-reference.md#output-format).
- **File prefix**, **Save folder**, and the near-active-file options control where files land and how they are named - see [File operations](file-operations.md).
- **Split recordings automatically** interacts with merged output as described above - see [Splitting](splitting.md).

For the full list of every plugin setting, see the [Settings reference](settings-reference.md). For the basics of starting, pausing, and saving a recording, see [Recording](recording.md).

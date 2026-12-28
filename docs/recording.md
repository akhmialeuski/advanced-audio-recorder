# Recording

Start a capture from the ribbon or the command palette, watch live feedback in the status bar, drop markers as you go, and when you stop the plugin writes the file and inserts an embed link into your note. This page covers the whole workflow: buttons, status-bar states, save stages, and what happens when a recording is interrupted.

- [Starting a recording](#starting-a-recording)
- [Switching the input device](#switching-the-input-device)
- [Recording in mono](#recording-in-mono)
- [The status bar while recording](#the-status-bar-while-recording)
- [Marking moments while recording](#marking-moments-while-recording)
- [Pausing and resuming](#pausing-and-resuming)
- [Stopping and saving](#stopping-and-saving)
- [Losing the input device](#losing-the-input-device)
- [Where the link goes](#where-the-link-goes)
- [Naming recordings](#naming-recordings)
- [Crash recovery](#crash-recovery)
- [Recording on mobile](#recording-on-mobile)
- [Automatic splitting](#automatic-splitting)
- [Related settings](#related-settings)

## Starting a recording

Click the **microphone icon** in the left ribbon, or run **Start/stop recording** from the command palette (`Ctrl/Cmd + P`). No hotkey is assigned by default. Set one under **Settings > Hotkeys**. On desktop you can also start and stop it from a terminal, except a session that records this computer's own output, which needs a click in Obsidian. See [Command line](command-line.md).

```bash
obsidian advanced-audio-recorder:record
obsidian advanced-audio-recorder:stop
```

The plugin remembers the **active note and cursor** at start (see [Where the link goes](#where-the-link-goes)), and a `Recording started` notice confirms the session. If it cannot start, it says why:

| Cause                        | Notice                                                                   |
| ---------------------------- | ------------------------------------------------------------------------ |
| Microphone permission denied | `Microphone access denied. Please grant permission in browser settings.` |
| No input device              | `No microphone found. Please connect an audio input device.`             |
| Device in use by another app | `Microphone is in use by another application.`                           |
| Format not supported         | The reason from the capability check                                     |

If recording does not work, run **Test recording** in settings and check **System info** (see [Troubleshooting](troubleshooting.md)).

## Switching the input device

Run **Select audio input device**: a quick picker lists every detected input, the one in use marked **(current)**. Your choice is saved immediately, confirmed by a notice, and used by the next recording, handy for moving from the laptop mic to a headset before a meeting. The same setting is under [Audio input](settings-reference.md#audio-input).

### Recording this computer's own output

To capture the other side of a call:

- **Include system audio** (under [Audio input](settings-reference.md#audio-input)) records two tracks, the microphone as configured and this computer's output, and mixes them into one file named `<file prefix>-multitrack-<timestamp>.<ext>`. There is nothing else to configure. Automatic splitting is skipped for such a session, with a notice. It is off on mobile and while multi-track recording is on.
- **A track of your own** via **Track N source** in [Multi-track recording](multi-track-recording.md), for three tracks, one file per track, or level correction of the remote side.

The direct capture works on Windows, and on macOS 14.2+ with an Obsidian installer built on Electron 39.6+. Otherwise the switch names the reason. On a Mac, allow **Obsidian** once under **System Settings > Privacy & Security > Screen & System Audio Recording** (**Screen Recording** on macOS 14), adding it with **+** if missing, then restart Obsidian. macOS may never prompt, so do it before the first call. When the capture is refused, see [This computer's output is not recorded](troubleshooting.md#this-computers-output-is-not-recorded).

Elsewhere, record an input that carries the system output (a Stereo Mix device or a virtual cable). Such inputs are marked `(system audio)` in the dropdowns. See [Recording a call with its remote participants](use-cases/meeting-notes-workflow.md#recording-a-call-with-its-remote-participants).

![The Include system audio switch turned on under Audio input, above the description of what the paired session records and of the platforms that grant the system output](images/settings-include-system-audio.png)

## Recording in mono

A recording keeps the device's channel layout by default. **Recording channels** under [Audio input](settings-reference.md#audio-input) can reduce it to mono during capture:

| Option                      | What it records                        |
| --------------------------- | -------------------------------------- |
| **Same as input device**    | The device's layout (default)          |
| **Mono (mix all channels)** | The average of all channels            |
| **Mono (left channel)**     | Only the first channel, at full level  |
| **Mono (right channel)**    | Only the second channel, at full level |

Left/right exist for interfaces with two mono inputs exposed as one stereo device: one mic through it gives a stereo file with the voice on one side. Picking that channel keeps full level, while mixing would fold in the silent channel and lose 6 dB.

- The downmix happens during capture on every format (mono WAV is half the size, compressed formats spend the whole bitrate on one channel). No extra re-encode.
- It applies to single-track recordings and **Test recording**. Multi-track sessions use **Track N channels** per track.
- It is disabled (choice kept) while the device is mono-only or disconnected. A mono option on a mono device still works.
- Fix existing stereo files with **Channels** in [Convert audio format](file-operations.md#convert-audio-format) or [Clean up audio](audio-cleanup.md#channels).

### Automatic silent-channel prompt

With **Detect silent channel after recording** on (**Audio processing & feedback**, default on), one file per track (the first part, for split sessions) is checked for stereo with one silent channel. If found, a notice names the recording and offers **Convert to mono**, opening the [conversion dialog](file-operations.md#convert-audio-format) preset to keep the live channel. With several such recordings it has a button for each, and stays for the rest after you press one. Sessions over 20 minutes are skipped without decoding. Shorter ones are probed first, and the check uses short RMS windows so a brief real sound is not averaged away.

## The status bar while recording

The ribbon microphone turns red and pulses (no pulse with reduced motion), and the status bar shows the controls:

![Status bar showing Recording with Add marker, Pause, and Stop buttons](images/status-bar-recording.png)

| Element                             | When                               | What it does                          |
| ----------------------------------- | ---------------------------------- | ------------------------------------- |
| `Recording...` / `Recording paused` | While a session is active / paused | Status label                          |
| **Add marker**                      | **Markers and chapters** on        | Bookmark or chapter at the live point |
| **Pause** / **Resume**              | While recording / paused           | Pause or resume                       |
| **Stop**                            | Always during a session            | Stop and save                         |

The buttons are Obsidian icon buttons: keyboard-focusable, pressed with Enter or Space, named for screen readers and in tooltips.

### Live feedback

Configurable under **Settings > Audio processing & feedback**. Turning them off only hides them.

- **Input level meter** (default on): a live VU meter, read by screen readers as a percentage.
- **Recording stats** (default on): elapsed time (`m:ss` or `h:mm:ss`, active time only, pauses excluded) and total size (summed over tracks and parts).

## Marking moments while recording

With **Markers and chapters** on, flag a moment as it happens (a new topic, an action item, a good take):

1. Click **Add marker** in the status bar or run **Add marker/chapter at current position** (while recording or paused).
2. Name it and choose **bookmark** (a jump point) or **chapter** (a segment boundary).
3. Confirm.

**Add bookmark at current recording position** and **Add chapter at current recording position** skip the kind choice and can be bound to hotkeys.

![Marker naming dialog with a name field and a bookmark/chapter kind selector](images/dialog-add-marker.png)

- **The time is frozen when you trigger it**, however long naming takes.
- **Markers are saved with the recording** into its sidecar, so they are there the first time you open it in the [player](audio-player.md#markers-and-chapters). If the recording stops while the dialog is open, the marker is saved with its default name and your edit is applied afterwards.

## Pausing and resuming

Click **Pause** or run **Pause/resume recording** (offered only during a session, so its hotkey is otherwise free). The label becomes `Recording paused` with a notice. **Resume** brings back `Recording...`. Paused time does not count in the elapsed time or size. You can add markers while paused.

## Stopping and saving

Click the ribbon icon, **Stop**, or run **Start/stop recording**. The plugin then:

1. **Stops the recorder** and waits for the last chunk.
2. **Flushes** audio still buffered in memory to disk. A `Recording stopped` notice means the recorder is free again. The steps below run in the background.
3. **Assembles** the segments, and encodes them when the format is made after the recording (MP3, FLAC, a compressed mix).
4. **Writes** the file to the save location. A recording saved in the format it was captured in is written piece by piece as `<name>.<ext>-aar<device>-saving.tmp`, and gets its own name once all of it is on disk.
5. **Inserts the [embed link](#where-the-link-goes)** into the note.
6. **Cleans up** the temporary segment files, then shows `Saved 1 audio file(s)`.

### Recording again while the last one saves

A new recording can start while the previous one is saving, so back-to-back meetings are captured from the first second.

- Saves run **one at a time**, in stop order (encoding or mixing a long compressed recording holds it in memory). Each inserts its own links and runs its own [transcription after recording](transcription.md#three-ways-to-run-it).
- Quick notes work while saves wait. The [recording panel](recording-panel.md#recordings-being-saved) lists the running save with its stage and the ones waiting.
- A save unfinished when Obsidian closes is not lost: its audio is on disk and offered under [Crash recovery](#crash-recovery).
- The ribbon shows only the capture: it stops being red once the microphone is released (with the system mic indicator). Its tooltip counts saves (**Advanced Audio Recorder: start/stop recording (1 recording saving)**). Pressing it while recorders are still stopping shows `The recording is still stopping.`

### Save progress in the status bar

| Progress | Stage                 |
| -------- | --------------------- |
| 0%       | `Saving...`           |
| 20%      | `Flushing buffers...` |
| 40%      | `Assembling audio...` |
| 60%      | `Writing file...`     |
| 80%      | `Cleaning up...`      |
| 100%     | `Saved`               |

A recording in progress takes the status bar. The save's progress returns when it stops. Waiting saves are counted, e.g. `Assembling audio... (1 more waiting)`. A slow save of a long recording is normal.

## Losing the input device

If an input disappears (USB pulled, Bluetooth dropped, OS switched devices):

- A single-track session, or a multi-track one that lost its last input, **stops and saves** everything captured so far.
- A multi-track session with a live input left keeps recording and ends only the lost track, named in a notice.
- During that save the status bar prefixes every stage with `Input lost`. The recorder is idle again at once, as after a normal stop.
- An input lost while a stop you pressed is already writing is not a disconnection. The save completes normally.

## Where the link goes

The embed follows **Settings > Files and links**: `![[filename.ext]]` with **Use [[Wikilinks]]** on (default), otherwise a Markdown embed with spaces as `%20`. **New link format** decides how much path is written, and Obsidian adds the folder whenever the bare name would be ambiguous, so the link always points at the new recording.

By default the link goes to the cursor of the note active when you **stop**. **Insert at original position** (**File storage**, default off) uses the note and cursor from when you **started**, even if you navigated away. It is an offset into the note as it was at start, so editing text above it while recording can shift it.

The link is written in every view mode: a note in **Reading view** (no cursor) gets it at the end. A note closed during the recording gets it at the remembered line. Which _folder_ the file goes to is set by [file storage](settings-reference.md#file-storage).

## Naming recordings

New recordings are named by **File name template** (**File storage**), read when a recording starts. The default `{{prefix}}-{{source}}-{{timestamp}}` keeps the old names (unless the **File prefix** is empty, starts with a space or dash, ends with a dash or has two dashes in a row, since dashes fold as below).

| Variable        | Becomes                                                                                    | Example                    |
| --------------- | ------------------------------------------------------------------------------------------ | -------------------------- |
| `{{prefix}}`    | **File prefix**                                                                            | `recording`                |
| `{{notename}}`  | Name of the active note at start. Empty outside a note                                     | `Chorus idea`              |
| `{{source}}`    | Input device of the track (non-alphanumerics removed), `multitrack` for a mix              | `BuiltinMicrophone`        |
| `{{track}}`     | Track number. Empty for the mix                                                            | `2`                        |
| `{{timestamp}}` | Start time in the classic form                                                             | `2026-11-04T09-05-07-000Z` |
| `{{date}}`      | Start day. A [Moment format](https://momentjs.com/docs/#/displaying/format/) after a colon | `2026-11-04`               |
| `{{time}}`      | Start time. Moment format after a colon                                                    | `09-05-07`                 |

Defaults are `YYYY-MM-DD` and `HH-mm-ss` (e.g. `{{date:YYYYMMDD}}`, `{{time:HH-mm}}`). Nothing is run as code. Unknown names, including near misses like `{{Date}}`, are refused in the settings.

| Template                                        | File name                                 |
| ----------------------------------------------- | ----------------------------------------- |
| `{{notename}} {{date}}`                         | `Chorus idea 2026-11-04.webm`             |
| `{{notename}}-{{date:YYYYMMDD}}-{{time:HH-mm}}` | `Chorus idea-20261104-09-05.webm`         |
| `{{prefix}}-{{timestamp}}`                      | `recording-2026-11-04T09-05-07-000Z.webm` |

The result is cleaned into a valid path:

- Empty variables vanish and the dashes around them fold (`recording-<timestamp>` outside a note). Double dashes become one. No dash or space at either end.
- `\ / : * ? " < > |` become dashes. Dots become dashes in the note name only (they would look like an extension).
- A long note name is trimmed so the whole name stays within 194 bytes (room for part and temp suffixes). Non-Latin letters take more bytes, so Cyrillic titles are cut sooner.
- An empty result falls back to the timestamp. Tracks that would collide are numbered `-2`, `-3`.

Split parts and converted files are named after the recording's file name. Times are local.

## Crash recovery

While recording, the plugin journals what is on disk in `recording-journal.json` (plugin folder, with a `.bak` copy) and writes audio to temporary `.tmp` files as it goes. After a crash, power loss, disabling the plugin or closing Obsidian mid-recording, or a phone OS closing the app, the next launch lists each interrupted session (start time, length on disk, files left). Every session has its own **Recover audio** and **Discard**, so answering for one leaves the others alone. A session that could not be recovered or removed completely stays in the list to try again:

| Choice            | Effect                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Recover audio** | Reassembles surviving segments into playable files where the recording was being saved. No re-encoding, so a truncated stream still plays    |
| **Discard**       | Deletes temporary segments, and on mobile the session's part files too (they are the recording). Desktop auto-split parts are never touched. |
| **Decide later**  | Leaves every session not answered yet. Asks again next launch                                                                                |

- Desktop sessions leave raw segments that are reassembled. Mobile sessions leave whole parts that are handed back as they are, keeping their normal names (`-part1`, …), and raw segments of the audio after the last part, reassembled the same way.
- Output: `<name>-recovered.wav` for WAV (PCM), `<name>-recovered.<ext>` in the raw recorder container otherwise, in the folder the recording was going to (not the current save folder).
- A multi-track **Single file** session also gets its merged `multitrack` file, mixed with the session's format, levels and positions. The recovered tracks stay beside it. If a track failed or wrote nothing, or the mix fails, there is no mix and a notice says so. Mobile part sets are not mixed.
- **Audio still in memory** at the crash is lost. That is at most the last 30 seconds or so (about 35 for compressed formats), and nothing while the recording is paused. A phone also writes it when Obsidian goes to the background. Everything written before is recoverable.
- **Closing Obsidian** normally while recording loses no audio: the last of it is written first, and the recording is offered on the next launch instead of being saved then. Markers dropped during a recording that was interrupted, by closing Obsidian or by a crash, are not kept.
- **Temporary files are found even without the journal**, by their names (`...-aar<device>-...-part1.webm.tmp`). They are offered with a note that nothing records what they belong to: if that recording is already saved in your vault, discard them. Files left by version 2.7.0 or older are not found this way.
- **A save cut short loses nothing.** The temporary segments are deleted only once the finished file has its name. A leftover `...-saving.tmp` file is removed at the next launch, and the segments it was made from are offered.
- **Another device's recording is left to that device** when its files reach this vault by sync. It is offered here only after a week without a new file.
- A session that was being split can come back as several files, one for each part that was not finished.
- A compressed track needs its first segment (container header). Without it the track is reported as failed.
- Sessions with no surviving files, and entries whose parts you deleted, are pruned silently.

## Recording on mobile

Recording works in the mobile app within platform limits (blocked options are greyed out, not hidden). See also [Mobile support](mobile-support.md).

- **One track, default microphone.** Multi-track and device selection are desktop-only. A synced multi-track config records a normal single track.
- **Formats follow the device**, probed at runtime. iOS records AAC (`mp4`/`m4a`) natively and converts to others on save where an encoder exists. Android records Opus (`webm`/`ogg`) natively. An unrecordable synced format falls back to the best available, with a notice.
- **Long recordings become parts.** At about 50 MB the recorder rotates: what was recorded is saved as a complete part (`-part1`, `-part2`, …) and capture continues. **Split recordings automatically** rotates on your chosen duration too.
- **Leaving Obsidian writes the audio to disk.** If the system closes the app in the background, the recording is offered for recovery. A crash with the app on the screen costs about the last half minute.
- **Local whisper.cpp is desktop-only**. If a synced config selects it, auto-transcription after recording is skipped with a notice.
- **The OS pauses background apps**: locking the screen, switching apps or a call can interrupt capture. Keep the app in front and the screen on.
- Device-bound settings are stored per platform, so desktop and phone keep their own.

### Mobile recording banner

**Show recording banner** (**Settings > Mobile**, default on) shows a floating banner with a recording dot, the elapsed time and a full-size stop button, below the note header by default (the mobile app has no ribbon indicator). The time follows your system text size, the stop button works from a keyboard, and the dot does not pulse with reduced motion.

![The mobile recording banner with a pulsing dot, the elapsed time 1:23 and a stop button, floating below the note header on a phone](images/mobile-recording-banner.png)

Drag it anywhere. On release it snaps to one of six places (top or bottom, left, centre or right), stays there for later recordings and rotations, and keeps above the navigation bar and the keyboard toolbar. A drag never stops the recording, only a tap on stop does. **Banner position** offers the same places (**Top center** resets it) and syncs with the vault.

![The mobile recording banner resting at the bottom right of a phone screen, above the navigation bar](images/mobile-recording-banner-bottom-right.png)

## Automatic splitting

With **Split recordings automatically** on, a long recording is saved as fixed-length parts (`recording-...-part1.webm`, …), each written while recording continues, with links to all parts inserted at stop. **Part duration** is 15 minutes by default (1-180). WAV splits sample-exactly. Compressed formats restart the recorder, so parts are approximate and may have a sub-second gap. A multi-track session mixed into one file is not split (a notice says so). Details: [Splitting](splitting.md).

## Related settings

| Setting                                                                                                                         | Reference                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Input device**, **Include system audio**, **Sample rate**, **Recording channels**                                             | [Audio input](settings-reference.md#audio-input)                                |
| **Recording format**, **Bit depth**, **Audio bitrate**                                                                          | [Output format](settings-reference.md#output-format)                            |
| **Save folder**, **Save recordings near active file**, **File prefix**, **File name template**, **Insert at original position** | [File storage](settings-reference.md#file-storage)                              |
| **Split recordings automatically**, **Part duration**                                                                           | [Audio splitting](settings-reference.md#audio-splitting)                        |
| **Markers and chapters**                                                                                                        | [Audio player](settings-reference.md#audio-player)                              |
| **Input level meter**, **Recording stats**, noise suppression, echo cancellation, automatic gain control                        | [Audio processing & feedback](settings-reference.md#audio-processing--feedback) |
| **Show recording banner**, **Banner position**                                                                                  | [Mobile](settings-reference.md#mobile)                                          |

See also: [Getting started](getting-started.md) · [Multi-track recording](multi-track-recording.md) · [Audio player](audio-player.md) · [Formats](formats.md) · [Transcription](transcription.md) · [Troubleshooting](troubleshooting.md)

# Enhanced audio player

The **Enhanced audio player** replaces Obsidian's built-in audio embed (`![[recording.webm]]`) with a richer player: a waveform seek bar, playback speed, skip buttons, volume and mute, voice boost, loop, chapter repeat, a time display, per-file markers and chapters, and a copy-timestamp-link action. A part-heard recording resumes where it stopped, the lock screen and media keys can drive playback, a strip of controls appears in the status bar while a recording plays, and every action is also a command you can bind to a hotkey. It is on by default, works in Reading view and Live Preview, and falls back to Obsidian's native embed for video, undecodable files, or when turned off.

- [Where the player is switched](#where-the-player-is-switched)
- [How the takeover works](#how-the-takeover-works)
- [The controls](#the-controls)
- [Resuming where you left off](#resuming-where-you-left-off)
- [Playback controls in the status bar](#playback-controls-in-the-status-bar)
- [System media controls](#system-media-controls)
- [Playback commands and hotkeys](#playback-commands-and-hotkeys)
- [Markers and chapters](#markers-and-chapters)
- [Searching markers across the vault](#searching-markers-across-the-vault)
- [Exporting chapters and markers](#exporting-chapters-and-markers)
- [Timecode links](#timecode-links)
- [Audio, video, and unsupported files](#audio-video-and-unsupported-files)
- [Related settings](#related-settings)

![Enhanced audio player embedded in a note with the waveform seek bar and control row](images/player-overview.png)

## Where the player is switched

1. Open **Settings > Advanced Audio Recorder**.
2. Open the **Audio player** section.
3. **Enhanced audio player** is the master switch. Turning it off gives every embed back to Obsidian's player.
4. **Show waveform** and **Markers and chapters** (both on by default) and **Skip step** are offered only while it is on.

![Audio player settings with the enhanced player, show waveform and markers and chapters toggles all on, and the skip step field](images/settings-audio-player.png)

Flipping the master switch re-renders open notes and boards so their embeds are rebuilt. The three rows under it apply **in place** to open players, without a re-render and without interrupting playback.

## How the takeover works

- **Embed registry.** The plugin registers an embed creator for `wav`, `webm`, `ogg`, `mp3`, `mp4`, `m4a`, `aac` and `flac`, so Obsidian builds the embed through the plugin in **both Reading view and Live Preview**.
- **Fallback.** When that internal API is unavailable, a Markdown post-processor takes over embeds in **Reading view only**, and a console warning says so.
- **Clean teardown.** Each player is a render child torn down with its note or leaf. If rendering throws, the embed degrades to a plain native `audio` element so the audio still plays.

One audio element is shared per playback position (the recording's path plus any `#t=` start), so switching between Reading view and Live Preview does not restart playback. Two embeds of one recording at different positions each get their own element. Players keep their right-click menu and timecode-link playback in **pop-out windows**, and work in the desktop and mobile apps alike (see [Mobile support](mobile-support.md)).

## The controls

Only the master toggle, the two windows and **Skip step** are settings. Everything else is fixed, except **Voice boost**, which applies whatever the **Audio cleanup defaults** describe.

![Enhanced player control row showing play, skip back, skip forward, speed, mute, volume, voice boost, loop, chapter navigation, time, and copy-link buttons](images/player-controls.png)

### Waveform seek bar

- **Click or drag** to seek. A drag that leaves the bar still tracks.
- **Keyboard:** arrow keys move **5 seconds** (`ArrowRight`/`ArrowUp` forward, `ArrowLeft`/`ArrowDown` back), `Home` and `End` jump to the start and end. Screen readers see a slider.
- The **played portion** uses the theme accent color.
- Waveforms are **cached** per file revision (path, modification time, size), so scrolling, resizing and switching views redraw without decoding again. Decoding waits until the player nears the viewport and fills in progressively, so even an hour-long recording never blocks the interface.
- **Plain-bar fallback:** a file over **1 GB** on the desktop or **256 MB** on mobile, or one the app cannot decode, gets a plain but seekable progress bar. Turning off **Show waveform** always uses it, and then no audio is decoded at all.

![Waveform seek bar with the played portion highlighted in the theme accent color and a position thumb](images/player-waveform-seek.png)

![Plain seekable progress bar shown when the waveform is disabled or the file is too large to decode](images/player-plain-bar.png)

### Playback speed

The **speed** button lists `0.5x`, `0.75x`, `1x`, `1.25x`, `1.5x`, `1.75x`, `2x`, `2.5x` and `3x`, with a check beside the current rate. New players start at `1×`.

![The playback-speed menu listing the nine presets from 0.5x to 3x, with a check beside 1x](images/player-speed-menu.png)

### Skip forward and back

The **back** and **forward** buttons move by **Skip step** (10 seconds by default), clamped to the track. Their labels name the step in force.

### Volume and mute

The **volume slider** goes from 0 to 1, and dragging it above 0 while muted unmutes. The **mute** button shows its state in its icon.

### Voice boost

**Voice boost** applies the [audio cleanup](audio-cleanup.md) chain to the recording **while it plays**, so a quiet passage becomes intelligible without writing a processed copy. It uses the stages under **Audio cleanup defaults** and never touches the file: switching it off restores the original sound.

- Every player on screen follows the one switch, including players rendered later. It lasts for the session and is not saved, so Obsidian starts with it off.
- Only stages switched on in the defaults are applied. With the stock defaults (high-pass on, gate and leveling off) the change is subtle. With every stage off the button says there is nothing to apply.
- Stages run in the offline order, and the gate uses the same window, threshold and hysteresis, so a threshold tuned in the cleanup dialog behaves the same live.
- There is no decoding and no size or length limit, so it works on recordings far too long to clean up as a file.
- It needs Web Audio nodes. Without them the button is not offered. A recording the app will not hand over for processing keeps playing normally, outside the chain.

![The enhanced player control row with the voice boost button pressed, between the volume slider and the loop button](images/player-voice-boost.png)

### Loop

**Loop** repeats the recording at its end. It starts off and stays on for the shared audio element once enabled.

### Repeat chapter

**Repeat chapter** replays the chapter playback is inside: reaching the next chapter returns to the start of this one, and the last chapter repeats up to the end of the recording. A chapter jump, a marker click, a seek-bar drag or a system scrubber drag moves the repeat to the new chapter. The button appears only with **Markers and chapters** on, starts off per recording, and is not remembered between sessions.

### Time display

Shows **elapsed / total** (for example `1:05 / 3:42`), both formatted to the same width. When the browser does not report a duration up front (common for MediaRecorder WebM), the file is probed so the total fills in.

### Copy timestamp link

The **link** button copies a [timecode link](#timecode-links) to the current position, such as `[[recording#t=90|1:30]]`, following your vault's link format, and a notice confirms it. The [right-click menu](#markers-and-chapters) copies one for any other position.

## Resuming where you left off

A part-heard recording starts next time where you stopped. The position is saved when playback pauses and when the note closes. A position in the **first 15 seconds** is not saved. One in the **last 15 seconds**, or playing to the end, clears it so the next play starts from the beginning.

The position lives in the recording's [sidecar](#markers-and-chapters), so it follows renames and goes to the trash with the recording. A sidecar created only for the position goes to the trash once the position is cleared. An embed with a [timecode link](#timecode-links) such as `![[recording#t=1:30]]` starts where the link says, not at the remembered position.

## Playback controls in the status bar

While an enhanced player is playing, a compact strip of controls appears in the status bar (the slot that shows `Recording...` during capture), so you can drive playback without scrolling back to the embed.

![Status-bar playback controls with skip back, play or pause, stop, skip forward, mute, a volume slider, add marker, add chapter, repeat chapter, and the elapsed over total time](images/status-bar-playback-controls.png)

- **Skip back / forward** by **Skip step**, **play or pause**, and **stop** (which resets to the start).
- **Mute** and a **volume slider**, behaving as in the embed.
- **Add marker** and **add chapter** at the current position, shown only with **Markers and chapters** on and the note in an editable view.
- **Repeat chapter**, shown whenever **Markers and chapters** is on, including in Reading view.
- The **elapsed / total** readout.

Speed is left out to keep the strip compact. Use the embed or the [speed commands](#playback-commands-and-hotkeys). The buttons are Obsidian icon buttons with names for keyboard, screen-reader and tooltip use. Both surfaces drive the same shared audio element, so an action in one shows in the other.

The strip appears when playback starts and disappears on stop (its own stop button or the **Stop playback** command) or at the end of the recording. Pausing keeps it, so you can resume from it. Recording takes the slot while it runs, and the strip comes back afterwards if audio is still active.

## System media controls

While a recording plays, it is announced to the operating system, so the **lock screen, media keys and headset buttons** can drive it. The announcement names the recording and the current chapter and reports the position for a scrubber.

The system gets **play**, **pause**, **stop**, **skip back**, **skip forward** and **seek to a position**, plus **previous** and **next track** (which move between chapters) when **Markers and chapters** is on. Skips use **Skip step** unless the system asks for its own offset. A scrubber drag seeks to a position and moves the chapter repeat with it. All of these drive the same element as the embed and the status bar. The announcement is withdrawn when playback stops or the plugin unloads. Platforms without media-session support are unaffected.

## Playback commands and hotkeys

Every playback action is a **command**. No hotkeys are assigned by default: bind them under **Settings > Hotkeys** (search `Advanced Audio Recorder`).

| Command                                          | What it does                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| Play/pause playback                              | Plays or pauses, like the play button.                                     |
| Stop playback                                    | Stops, resets to the start, dismisses the status-bar strip.                |
| Skip playback back / Skip playback forward       | Moves by **Skip step**.                                                    |
| Mute/unmute playback                             | Toggles output without changing the volume level.                          |
| Increase / Decrease playback speed               | Steps through the speed button's presets, stopping at either end.          |
| Go to previous chapter / Go to next chapter      | Jumps between chapters. Previous goes to the start when there is none.     |
| Repeat current chapter                           | Toggles the chapter repeat.                                                |
| Search markers and chapters                      | Opens the [vault-wide marker search](#searching-markers-across-the-vault). |
| Add bookmark at current playback position        | Drops a bookmark where playback stands.                                    |
| Add chapter at current playback position         | Drops a chapter where playback stands.                                     |
| Copy timestamp link at current playback position | Copies a link to where playback stands.                                    |

The marker search is always offered. Every other command exists **only while something is playing** (pausing keeps them), so a bound hotkey stays inert otherwise and the key is free for other uses. The chapter commands also need **Markers and chapters** on. The two add commands additionally need an editable view, as in the embed and status bar. The player menu's **Add marker here**, **Add chapter here** and **Copy timestamp link here** do the same at a clicked point, and the [command line](command-line.md#playback-markers-and-links) does them at a named time.

## Markers and chapters

With **Markers and chapters** on, each recording can carry **bookmarks** (jump points) and **chapters** (named segments). They are navigation aids stored beside the recording and never change the audio.

![The marker list under the seek bar, each row carrying a time, a title, an optional note, the segment length, a jump button, a move-to-position button, a colour and a delete button](images/player-marker-list.png)

**Adding.** Use the **bookmark** button or **double-click the waveform** for a bookmark, and the **chapter** button for a chapter. Each gets a default label you can rename, and a notice confirms it.

**On the seek bar**, bookmarks are **ticks** and chapters are **boundary lines** with a cap (title in a tooltip). Clicking either seeks there without changing play/pause.

![Seek bar with bookmark ticks and chapter boundary lines, each drawn in its marker colour](images/player-seek-ticks.png)

**The marker list** shows every entry in time order. You can:

- **Jump** with its play button (or by clicking the row in Reading view).
- **Rename** inline. Saved shortly after you stop typing.
- **Move** it by typing a time in any timecode form (`90`, `1:30`, `0:01:30`), or to the current position with the crosshair button, the quickest fix for a marker pressed a beat late. A meaningless time is reverted. One outside the recording is refused with a notice.
- **Note** it in the field under the title. An empty note field stays hidden until you focus the row.
- **Colour** it. The colour shows as an edge on the row and on its seek-bar tick.
- **Delete** it with the trash button.

The segment playback is inside is highlighted, each row shows its segment length, and moving a marker re-sorts the list. In Reading view the note is shown under the row and is part of its accessible name.

**Chapter navigation.** **Previous chapter** within **2 seconds** of a boundary goes to the chapter before, so a double press walks backwards. Later it restarts the current chapter. **Next chapter** goes to the following one.

**Right-click menu.** Right-click the player to add a **marker** or **chapter**, or copy a **timestamp link**, at the clicked position, alongside the [file actions](file-operations.md#where-the-menu-appears) for the recording. The add items need **Markers and chapters** and an editable note. Copying a link always works. Because the player belongs to a note, the menu ends with **Delete recording & link to file**, which also removes the embed. The menu opens in the window it was clicked in, pop-outs included.

![The player's right-click menu in a note, with Add marker here, Add chapter here and Copy timestamp link here above the file actions, from Audio file info through Structure transcript with a template to Delete recording & link to file](images/player-context-menu.png)

A player embedded at a timestamp, such as `![[standup.webm#t=90]]`, stands for one moment like a transcript link does, so its menu offers no delete: trashing the recording from one of dozens of links would break all the others.

![The right-click menu of a player embedded at a timestamp, with the same entries from Add marker here through to Export chapters and markers and no delete entry at the end](images/player-context-menu-timestamp.png)

**Editing versus read-only.** Markers are editable in Live Preview. In Reading view they are shown and clickable but read-only. The player starts read-only and enables editing only once it knows it is inside the editor.

**Storage and portability.** Markers live in a **sidecar** next to the recording, `<recording>.markers.json` (for example `recording.webm.markers.json`). It is the recording's **shared sidecar** (format version 2), which also holds the [speaker roster and rename history](transcription-speakers.md#naming-speakers) and the playback position. A marker's note and colour are written only when set, so an unchanged sidecar stays byte-identical. Version 1 files (markers only) are read as-is and upgraded on the next write.

- Markers **survive a plugin reinstall** and **travel with the vault**.
- Renaming or moving the recording **moves the sidecar**. A leftover sidecar already at the new name goes to the trash, or is renamed to `<sidecar>.orphan` if it cannot.
- Deleting the recording sends the sidecar to the **same trash** (per **Settings > Files and links > Deleted files**). To restore markers, chapters and speaker names, restore **both** files.
- When the last marker is deleted and nothing else remains, the sidecar is removed the same way.
- When a sidecar **cannot be moved to the trash**, a notice names the file that stayed.
- A sidecar that **sync delivers late** is not overwritten: the plugin reads the arriving file and applies the pending change to it.
- A sidecar that **cannot be read** (damaged JSON, sync conflict) is never overwritten. Writes pause, the file is re-read on every access so a fix needs no restart, and a refused marker edit says why and rolls the view back.

Markers can also be added [while recording](recording.md#marking-moments-while-recording). They attach to the sidecar at save.

## Searching markers across the vault

**Search markers and chapters** opens a fuzzy search over **every marker and chapter in the vault**, with nothing playing. A query matches the marker's name, its recording and its note. Each result shows the name, then the kind, recording, position and note. Choosing one plays the recording from there, as a [timecode link](#timecode-links) does.

The vault is scanned **once per session** on the first search, reading each sidecar at most once, so typing reads nothing further and the search stays fast on a phone. Renames, deletions and sidecars written outside a player (by a finished recording or generated chapters) keep the index current. Recordings with no markers are not indexed.

## Exporting chapters and markers

**Export chapters and markers** (recording context menu, the embed's editor menu, command palette) writes the markup in one of three forms:

- A **timecoded list**, timecode first, as a video description takes it, saved as `recording.chapters.txt` beside the audio.
- A **cue sheet**, `recording.cue`, for players and audio editors. Chapters only, since a bookmark is a point, not a track.
- A **Markdown outline** with **clickable** timecodes into the recording, inserted into the open note (Reading view too) or copied to the clipboard.

Timecodes share one width, so a recording over an hour reads as an `h:mm:ss` column. Marker notes follow a dash in the list and the outline. The cue sheet has no field for them. The action is offered on every recording, and one with no markers says so.

## Timecode links

A link with a `#t=` offset plays the recording from that position instead of opening the file:

| Format    | Example      | Meaning                |
| --------- | ------------ | ---------------------- |
| Seconds   | `#t=90`      | 90 seconds (1:30)      |
| `m:ss`    | `#t=1:30`    | 1 minute 30 seconds    |
| `h:mm:ss` | `#t=1:02:03` | 1 hour 2 min 3 seconds |

With a matching player visible, **clicking the link seeks it** and plays. With none on screen (for example scrolled away in Live Preview), playback starts from the file anyway and is controlled from the [status bar](#playback-controls-in-the-status-bar), so a transcript timestamp never opens the raw file in a new tab. An embed with a `#t=` offset shows that start until you play it, without moving other embeds of the file.

With **Timestamps as player links** on, each transcript timestamp is such a link with a readable alias (see [Transcription](transcription.md#output-where-the-transcript-goes)), so you can play the recording and click any line to jump there:

```markdown
![[meeting-notes.webm]]

[[meeting-notes.webm#t=6:33|6:33]] **Speaker 3** That's a lot of progress.
```

The status-bar strip follows every jump, so you can pause, skip or drop a marker as you read.

## Audio, video, and unsupported files

The enhanced player takes **audio-only** files. Files with a **video track** keep Obsidian's player so the video can be watched, and so do files the app **cannot decode**.

The kind comes from the file's **container metadata, not its extension**, probed once and cached, so an audio-only `.mp4` or `.webm` still gets the enhanced player. An unprobed file renders natively for a moment and is upgraded in place. The probe reads only the track list from the headers. If that gives no answer within a second, or the app does not claim to play the audio type, a hidden media element tries the file, and a load error means it cannot be played. With no answer after four seconds, the file is treated as audio for this session only.

The waveform is drawn up to the decode ceiling (**1 GB** desktop, **256 MB** mobile). Beyond it the [plain bar](#waveform-seek-bar) is used.

## Related settings

Under **Settings > Advanced Audio Recorder > Audio player**:

| Setting                   | Description                                                                                                             | Default |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------- |
| **Enhanced audio player** | Replace the built-in audio embed. Reveals the rows below. Applies to notes rendered after the change.                   | On      |
| **Show waveform**         | Draw a waveform behind the seek bar. When off, a plain seekable bar is shown and no audio is decoded. Applies in place. | On      |
| **Markers and chapters**  | Show the marker list and the marker and chapter controls. Markers are stored in a sidecar next to each recording.       | On      |
| **Skip step**             | Seconds the skip controls move by, **1 to 120**, in the embed, the status bar and the commands. Applies in place.       | 10      |

See also the [Settings reference](settings-reference.md#audio-player), [Features](features.md), and [Recording](recording.md) for markers added during capture.

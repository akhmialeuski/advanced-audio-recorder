# Splitting recordings

Splitting breaks one long recording into several shorter part files. **Advanced Audio Recorder** does this two ways: it can split a recording **automatically as you record**, writing each part to disk on the fly, or it can split an **existing audio file on demand** from the context menu. Both produce numbered parts named after the source, both can rewrite the links in your notes to point at the new parts, and both keep your original safe unless you explicitly ask to delete it.

- [Why split](#why-split)
- [Automatic splitting (during recording)](#automatic-splitting-during-recording)
- [Manual splitting (existing file)](#manual-splitting-existing-file)
    - [The split dialog](#the-split-dialog)
    - [Part naming](#part-naming)
- [Cutting at chapters](#cutting-at-chapters)
- [How link updating works](#how-link-updating-works)
- [Lossless vs lossy splitting](#lossless-vs-lossy-splitting)
- [Failure handling](#failure-handling)
- [Related settings](#related-settings)
- [Troubleshooting](#troubleshooting)

## Why split

A two-hour lecture or an all-day meeting recorded as one file is awkward to work with. Splitting it into parts helps you:

- **Stay under upload limits.** Most cloud transcription engines cap the size of a single request. The Whisper API in particular refuses anything over 25 MB per request, so a long recording must be broken up before it can be sent. See [Transcription](transcription.md) for the per-engine limits.
- **Navigate long material.** Shorter parts are quicker to open, scrub, and share. You can link to the exact part of a meeting that matters instead of one giant file.
- **Process big files in pieces.** Some actions (for example [Audio cleanup](audio-cleanup.md)) work better on shorter inputs. Split first, then clean or convert each part.
- **Keep recording reliably.** With automatic splitting on, each finished part is a complete file on disk while recording continues. On a phone, where the operating system can close a backgrounded app without warning, this limits what you can lose to the unfinished last part. On desktop the audio is written out every 30 seconds whether or not you split. See [Crash recovery](recording.md#crash-recovery).
- **Record WAV past the format's own ceiling.** A WAV file cannot describe more than 4 GB, which at 48 kHz stereo 16-bit is roughly six hours, and proportionally less at a wider [bit depth](formats.md#bit-depth). A notice warns at 90 percent of that, and a session that reaches the ceiling is refused at the moment you stop. Automatic splitting keeps every part well inside the limit, so it is what makes a WAV session of that length possible at all. See [Audio formats](formats.md#choosing-a-format).

---

## Automatic splitting (during recording)

When **Split recordings automatically** is enabled, a recording is saved as a series of fixed-duration part files (`recording-…-part1.webm`, `recording-…-part2.webm`, …) instead of one long file. Each finished part is written to disk while the recording continues, and the remainder recorded after the last boundary becomes the final part. Links to **all** parts are inserted into the note when the recording stops.

![Settings panel showing the Split recordings automatically toggle, Part duration number field, Part name suffix field, and Delete source after split toggle](images/settings-audio-splitting.png)

### Enabling it

1. Open **Settings > Advanced Audio Recorder > Audio splitting**.
2. Turn on **Split recordings automatically**.
3. Set **Part duration** (the number field accepts `1` to `180` minutes; the default is `15`). This value is the target length of every part.
4. Optionally set the **Part name suffix** (default `part`) that is appended with the part number - see [Part naming](#part-naming).
5. Record as usual. When you stop, the part files are written and all of their links are inserted into the active note.

### Precision at the boundary

How exactly a part lands on the configured boundary depends on the recording format:

| Source format          | Boundary precision                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **WAV** (PCM)          | **Sample-exact.** Parts are cut on a whole sample frame at exactly the configured duration, because raw PCM can be sliced cleanly.                                                               |
| **Compressed** formats | **Approximate.** The recorder restarts at each boundary, so each part is roughly the configured length (within a few seconds), and a sub-second capture gap may occur between consecutive parts. |

"Compressed" covers WebM, OGG, MP3, FLAC, MP4, M4A, and AAC. For a gap-free, sample-accurate split, record in **WAV** - see [Formats](formats.md) for the trade-offs of each container.

### Constraints

- **Worth turning on for mobile.** Automatic splitting works on a phone or tablet as well, and it is the setting that decides how much an interrupted recording can cost you there: a mobile session already rotates a part when its memory buffer fills (about 50 MB, roughly fifty minutes of audio), and the part duration moves that boundary in. See [Crash recovery](recording.md#crash-recovery).
- **Discarding an interrupted mobile session deletes its parts.** On a phone the parts of a session that never stopped are the recording itself, so the recovery dialog offers them as one set and **Discard** beside it removes them. Choose **Recover audio** to keep them. The parts of a desktop session are never deleted this way. See [Crash recovery on mobile](mobile-support.md#crash-recovery-on-mobile).
- **Not for merged multi-track.** A multi-track recording with **Output mode** set to `Single file` is mixed into one file and cannot be auto-split; the plugin shows a notice and saves the single merged file. To auto-split a multi-track session, use **Multiple files** output mode, where each track is recorded independently. See [Multi-track recording](multi-track-recording.md).
- **Changes apply next session.** Split settings changed during an active recording take effect on the **next** recording, not the one in progress.

After an automatically split recording stops, an embed link for every part is inserted into the active note:

```markdown
![[lecture-part1.webm]]
![[lecture-part2.webm]]
![[lecture-part3.webm]]
![[lecture-part4.webm]]
```

---

## Manual splitting (existing file)

You can split any existing audio file at any time, without re-recording it. This is the way to break up a file you imported, a recording you made before enabling auto-split, or a part that is still too long.

To open the split dialog, right-click the target audio in any of these places and choose **Split audio into parts**:

- the **File Explorer**,
- an audio **embed link** in the editor (`![[recording.webm]]`),
- an **embedded audio player** (right-click the [enhanced player](audio-player.md)).

### The split dialog

![The Split audio into parts dialog showing the source file name, Part duration number field, Part name suffix field, Bitrate dropdown, Delete source toggle, Update links dropdown, the Cut at chapters toggle, and the Split button](images/modal-split-audio.png)

The dialog header shows the **Source** file name and exposes these options. Each starts from your saved settings but can be changed for this one run:

| Option                    | What it does                                                                                                                                                                   | Range / values                                                    | Default                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Part duration**         | Length of each part in minutes. Type the value directly or adjust it with the up/down stepper.                                                                                 | `1`-`180` minutes                                                 | Your **Part duration** setting (`15`)                                  |
| **Part name suffix**      | Text appended with the part number to name each file. The description previews the resulting file name as you type. Invalid characters mark the field red and block the split. | Letters, digits, hyphens, and underscores only                    | Your **Part name suffix** setting (`part`)                             |
| **Bitrate**               | Bitrate used when re-encoding parts of a lossy source. **Hidden for WAV and FLAC sources**: WAV is split without re-encoding, and FLAC carries no bitrate.                     | `24` to `320` kbps, cut to what the source format writes          | Your **Audio bitrate** setting (`128`)                                 |
| **Delete source file**    | Remove the original file after a successful split, through Obsidian's own **Deleted files** handling.                                                                          | On / Off                                                          | Your **Delete source after split** setting (`Off`)                     |
| **Update links in notes** | How to rewrite the links that point at the source file across your vault - see [How link updating works](#how-link-updating-works).                                            | `Do nothing` / `Replace source link` / `Insert after source link` | Your **Update links after conversion** setting (`Replace source link`) |

Click **Split** to run. The dialog shows live progress text (`Reading source file…`, `Opening audio…` for a compressed source, `Writing part N of M…`, `Updating links…`, `Removing source file…`). `Decoding audio…` appears instead of `Opening audio…` when the recording has to be decoded whole first - see [Lossless vs lossy splitting](#lossless-vs-lossy-splitting). When it finishes, a notice reports the number of parts and the first part's name.

A **Cancel** button sits beside **Split** while the split runs. You do not have to wait on the open dialog either: if you close it while a split is still running, the split continues in the background, and a persistent notice mirrors its progress with a **Cancel** of its own until it completes. A cancel stops the split between two parts, or in the middle of a part being encoded from a compressed source. The parts already written go to the trash (a notice names any that could not be moved there), the source stays where it was, and no link in your notes changes. Once the last part is written, the split goes on to update the links and remove the source as you asked.

### Part naming

Each part file is named:

```
<source-basename>-<suffix><number>.<extension>
```

For a source `meeting.wav` split with the default suffix, you get `meeting-part1.wav`, `meeting-part2.wav`, and so on. The numbering is `1`-based and continues for as many parts as the duration produces.

- The **suffix** may contain only letters, digits, hyphens, and underscores (`A-Z`, `a-z`, `0-9`, `-`, `_`). Leading and trailing whitespace is ignored. An empty suffix falls back to the default `part`. Any other character is rejected with the notice _"Part suffix may contain only letters, digits, hyphens, and underscores."_ and the split does not run.
- The **extension** of the parts depends on the source format - see [Lossless vs lossy splitting](#lossless-vs-lossy-splitting). WAV sources stay `.wav`; a compressed source keeps its own extension when an offline encoder is available for it, and otherwise the parts are written as WAV (with a notice explaining the fallback).

---

## Cutting at chapters

A recording that carries chapters can be cut **at them** instead of every N minutes. The **Cut at chapters** switch appears in the split dialog once the recording is known to have chapters, and turning it on hides the part duration and the name suffix: neither applies, because the parts are as long as the chapters make them and each is named after the chapter it holds.

The names come from the chapter titles, with the characters a file name cannot carry replaced and a number appended when two chapters share a title. The audio before the first chapter, when a recording has any, is a part of its own named after the recording rather than after a chapter that starts later.

Everything else is unchanged. An uncompressed WAV is still cut **without decoding**, so a recording too large to hold in memory can still be split; every other format is cut out of the decoded audio exactly as an even split is; and links to the original are rewritten by the same rules an even split follows.

Bookmarks are left out. A cut divides the recording into parts, and a bookmark marks a point rather than a division.

## How link updating works

When **Update links in notes** is set to `Replace source link` or `Insert after source link`, the plugin rewrites the links that point at the source file so they point at the new parts instead. This is the same vault-wide mechanism used by **Convert audio format** (see [File operations](file-operations.md)).

What it covers:

- **The whole vault.** Every note that references the source file is updated, including notes that are not currently open. The plugin finds them through Obsidian's resolved-link index, so nothing is missed because a note happened to be closed.
- **Both link syntaxes.** Wikilinks (`![[recording.wav]]`) and Markdown links (`![](recording.wav)`), embeds and plain links alike, are all rewritten. Because the work is done on Obsidian's parsed link references, every link form the app indexes - including relative paths - is covered.
- **One link per part.** A single source link is replaced with one link per part. With `Replace source link` the source link is swapped for the part links; with `Insert after source link` the original link is kept and the part links are added after it.
- **Your link-format preferences.** New links are generated with `app.fileManager.generateMarkdownLink`, so they follow your vault's link settings (wikilinks vs Markdown links, shortest path, and so on). The embed marker (`!`) of the original link is preserved, so an embed stays an embed.

What it does **not** do:

- **Frontmatter properties are not rewritten.** A YAML property cannot hold several links at once, so links inside a note's frontmatter are left untouched. When such links exist, the plugin shows a notice reporting how many frontmatter links still point at the source file, so you can update them by hand if needed.
- **Stale references are skipped.** If Obsidian's metadata cache is momentarily behind the file's real content, the plugin skips that one reference rather than risk corrupting the note, and counts it as skipped.

How the replacement is laid out depends on whether the link is alone on its line:

- A link that occupies its **own line** is expanded into **one part link per line**, so a stack of part embeds reads cleanly.
- A link that **shares its line** with other content (for example a table row, a heading, or a callout title) gets the part links **separated by spaces** instead of line breaks, so the surrounding construct stays intact.

If you chose **Delete source file** but some links could not be updated (a stale reference was skipped), the plugin **keeps the source file** rather than leave those links broken, and shows a notice explaining why.

A source embed alone on its line is replaced by one embed per part, each on its own line. Before the split:

```markdown
![[meeting.webm]]
```

After splitting into three parts with **Replace source link**:

```markdown
![[meeting-part1.webm]]
![[meeting-part2.webm]]
![[meeting-part3.webm]]
```

---

## Lossless vs lossy splitting

The plugin picks the cheapest correct method based on the source format:

| Source                 | Method                                                                                                                                                                                  | Quality              | Memory                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------- |
| **WAV** (raw PCM)      | **Lossless byte-level split.** The raw sample data is sliced at whole-frame boundaries and each part reuses the original header with patched chunk sizes. No decoding, no re-encoding.  | **No loss.**         | One part at a time - **multi-gigabyte files are safe.**  |
| **Compressed** formats | **Decode once, re-encode per part.** The file is decoded from start to end in one pass, and each part is cut from the decoded audio as it arrives and re-encoded at the chosen bitrate. | Minor loss possible. | The file plus the part being encoded, **at any length**. |

Notes:

- **WAV is the safe choice for very long files.** Because byte-level splitting builds one part buffer at a time and never decodes the audio, even multi-gigabyte WAV recordings are split without loading the whole thing into memory. Sample format, channel layout, and sample rate are all preserved exactly.
- **Compressed sources are re-encoded**, so a small amount of quality loss is possible (lossy formats lose a little each time they are re-encoded). If the source's format has no offline encoder available, the parts are written as **WAV** and a notice explains the fallback.
- **Compressed parts are cut on exact sample frames**, at the same points a WAV split would cut, out of one continuous decode, so no audio is doubled or lost between parts and every part starts with a decoder that has heard what came before it. The number of parts is planned from the length the file's container states, which can differ from the decoded length by a few hundredths of a second, so the plan stops a quarter of a second short: a remainder shorter than that stays at the end of the last part rather than becoming a part of its own, and a file at most a quarter of a second longer than one part counts as shorter than one part.
- **A device that cannot decode the format as it splits** - for example an iOS version whose WebView lacks the WebCodecs audio decoder - decodes the whole file into memory first and slices the parts out of that, as earlier versions always did. That needs room for the **entire decoded** recording, so it is refused above the same size ceiling as the other features that decode a whole file (**1 GB** on the desktop, **256 MB** in the mobile app). The same path takes over, after removing any part already written, if splitting while decoding fails partway.
- **Parts are saved next to the source file**, in the same vault folder.

A source must be **longer than one part** to split. If the file is shorter than the configured part duration, the plugin shows _"File is shorter than one part."_ and does nothing.

---

## Failure handling

The split is designed so a failure never leaves you with a half-broken set of files:

- **Collision pre-check.** Before writing anything, the plugin checks that none of the target part names already exist next to the source. If any does, the split is **aborted** with a notice (_"File … already exists. Rename it or choose a different suffix."_) and no files are written. Rename the existing file or pick a different suffix and try again.
- **Mid-write rollback.** If writing fails partway through (for example, the disk fills up), the parts already written are **removed** and the **source file is kept**. You are back where you started.
- **Post-write steps are best-effort.** Once all parts exist on disk, the link update and optional source deletion run. If one of those fails, the parts are kept (they already exist) and the result is reported as a **partial** success, with a notice describing what went wrong. The source file is kept whenever links could not be fully updated.

---

## Related settings

These live under **Settings > Advanced Audio Recorder > Audio splitting** and seed the defaults for both automatic and manual splitting. See [Settings reference](settings-reference.md#audio-splitting) for the full table.

| Setting                            | Used by                        | Default | Notes                                                                  |
| ---------------------------------- | ------------------------------ | ------- | ---------------------------------------------------------------------- |
| **Split recordings automatically** | Automatic splitting only       | `Off`   | Not applied when several tracks are mixed into one file.               |
| **Part duration**                  | Automatic and manual splitting | `15`    | `1`-`180` minutes. Also the starting value in the manual split dialog. |
| **Part name suffix**               | Automatic and manual splitting | `part`  | Letters, digits, hyphens, and underscores only.                        |
| **Delete source after split**      | Manual split dialog default    | `Off`   | Seeds the **Delete source file** toggle in the split dialog.           |

The split dialog also reuses two settings from elsewhere:

| Setting                           | Section                                              | Default               | Role in splitting                                                              |
| --------------------------------- | ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------ |
| **Audio bitrate**                 | [Output format](settings-reference.md#output-format) | `128 kbps`            | Seeds the **Bitrate** field for re-encoding compressed parts (hidden for WAV). |
| **Update links after conversion** | [Output format](settings-reference.md#output-format) | `Replace source link` | Seeds the **Update links in notes** field in the split dialog.                 |

**See also:** [Recording](recording.md) · [Multi-track recording](multi-track-recording.md) · [Formats](formats.md) · [File operations](file-operations.md) · [Transcription](transcription.md) · [Audio cleanup](audio-cleanup.md)

---

## Troubleshooting

- **"File is shorter than one part."** - The source is shorter than the configured **Part duration**. Lower the part duration, or split a longer file.
- **"File … already exists. Rename it or choose a different suffix."** - A target part name collides with an existing file in the same folder. Rename the existing file or change the **Part name suffix**, then retry.
- **"Part suffix may contain only letters, digits, hyphens, and underscores."** - The suffix contains a disallowed character. Use only `A-Z`, `a-z`, `0-9`, `-`, or `_`.
- **"Encoding to "…" is unavailable; parts are saved as WAV."** - The source's compressed format has no offline encoder, so the parts were written as WAV instead. This is expected; convert them afterwards with **Convert audio format** if you need a compressed format.
- **"… frontmatter link(s) still point to the source file."** - Some links live in a note's YAML frontmatter, which cannot be rewritten. Update those property links by hand.
- **"Source file kept: … link(s) could not be updated."** - You asked to delete the source, but some links could not be rewritten, so the source was kept to avoid breaking them.
- **A compressed split runs out of memory** - Re-encoding decodes the whole file into memory. Split it in WAV instead (record in WAV, or convert to WAV first with **Convert audio format**), which splits losslessly one part at a time.
- **Automatic split did not happen** - Auto-split does not apply to merged (`Single file`) multi-track recordings. Confirm **Split recordings automatically** is on and that the recording is not a merged multi-track session.

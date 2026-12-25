# Recordings base

The **Recordings** view lists the recordings of your vault in [Obsidian Bases](https://help.obsidian.md/bases): each with its date, length, transcript, speakers, markers and linked note. Filters, sorting and grouping are the ones of Bases.

- [Opening the list](#opening-the-list)
- [What it shows](#what-it-shows)
- [Opening a recording and its actions](#opening-a-recording-and-its-actions)
- [Filtering, sorting and grouping](#filtering-sorting-and-grouping)
- [Using the view in your own base](#using-the-view-in-your-own-base)

---

## Opening the list

1. Open the command palette with `Ctrl+P` (`Cmd+P` on macOS).
2. Run **Open the recordings base**.

The first run creates `Recordings.base` in the **Save folder** of the settings (the vault root when it is empty) and opens it. It lists every audio file of the vault, newest first. Later runs open the same file as you left it, so change its filters and columns freely. If you delete, move or rename it, the next run creates a new one.

The list needs the **Bases** core plugin. When it is off, the command says so and creates nothing: turn it on under **Settings > Core plugins** and run the command again.

## What it shows

| Column          | What it holds                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**        | The recording. Always the first column.                                                                                                            |
| **Date**        | When the file was created. This column and any other between the name and the duration are properties picked under **Properties** in Bases.        |
| **Duration**    | The length, or `unknown` when it cannot be read.                                                                                                   |
| **Transcript**  | `Yes` or `No`, with the number of parts the last run could not transcribe.                                                                         |
| **Speakers**    | The speakers of the transcript, by the names you gave them.                                                                                        |
| **Markers**     | How many chapters and bookmarks the recording has.                                                                                                 |
| **Linked note** | The note the transcript was written into, or else the first note that links or embeds the recording. `+2` means two more, named when you hover it. |

The list shows the first 100 recordings, and **Show more** adds the next 100. The rows follow changes on their own: a transcription that finishes, a renamed speaker, a new marker, a note that starts to link the recording.

Audio files have no properties of their own in Obsidian, only the ones every file has, such as its name, folder, size and dates. A note property picked as a column stays empty.

## Opening a recording and its actions

- Click a row to open the recording, or the name of the linked note to open the note. With `Ctrl` (`Cmd` on macOS) or the middle mouse button it opens in a new tab.
- Right-click a row, or press the button with three dots beside the name, for the same actions the [file menu](file-operations.md) of a recording has.
- With the keyboard, `Tab` moves through the names, the menu buttons and the notes, and `Enter` opens.

On a narrow screen the table scrolls sideways, like the table view of Bases.

## Filtering, sorting and grouping

Use **Filter**, **Sort** and **Group** in the toolbar of the base. They work with the properties of a file, for example:

- one folder: `file.inFolder("Meetings")`
- one format: `file.ext == "m4a"`
- grouped by `file.folder`

The columns from **Duration** to **Linked note** are drawn by the plugin and are not properties, so Bases cannot filter, sort or group by them.

## Using the view in your own base

Pick **Recordings** as the layout of a view in any base. The view draws only the audio files among the results, so a base of notes shows none until its filters let audio files in. A base can also be embedded in a note with `![[Recordings.base]]`.

When the plugin is turned off, an open list says so. Open the base again once the plugin is back on.

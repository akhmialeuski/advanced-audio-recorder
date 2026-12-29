# Mobile support

Advanced Audio Recorder runs in the **Obsidian mobile app** (iOS and Android) as well as on the desktop. You record straight into a note, play recordings back in the enhanced waveform player with markers and chapters, convert and split files, clean up noisy audio, and transcribe with a cloud engine - all from your phone or tablet. A handful of features stay desktop-only because they rely on hardware or capabilities the mobile app does not expose. Where a setting is unavailable, the plugin **greys it out** rather than hiding it, and it never fails silently. This page collects everything that is specific to mobile in one place.

- [What works on mobile](#what-works-on-mobile)
- [Platform-specific limitations](#platform-specific-limitations)
- [Crash recovery on mobile](#crash-recovery-on-mobile)
- [Recording formats and automatic fallback](#recording-formats-and-automatic-fallback)
- [Transcription on mobile](#transcription-on-mobile)
- [The mobile recording banner](#the-mobile-recording-banner)
- [Getting started on mobile](#getting-started-on-mobile)
- [Related pages](#related-pages)

![Two enhanced audio players in a note on a phone with icons at the phone's own size, the first with its playback controls above the waveform, the second with the marker controls as well and a list of two chapters](images/mobile-audio-player.png)

## What works on mobile

Most of the plugin works the same on a phone or tablet as on the desktop:

- **Recording.** Capture a single track from the device's microphone, with pause and resume, live status feedback, and markers dropped while you record. See [Recording](recording.md#recording-on-mobile).
- **The enhanced audio player.** Every embedded recording plays back in the enhanced waveform player - the waveform seek bar, playback-speed presets, skip, volume, mute, loop, the time display, timecode links, and per-file **markers and chapters** all work. The waveform itself is drawn for files up to **256 MB**, a quarter of the desktop ceiling, and a larger recording falls back to the plain seekable bar. The screenshot above is two of these players side by side on Android. See [Audio player](audio-player.md).
- **Markers and chapters.** Add, rename, and jump to bookmarks and chapters, stored in the same sidecar file next to each recording, so they travel with the vault across devices. See [Markers and chapters](audio-player.md#markers-and-chapters).
- **Format conversion.** Transcode a file to another format and bitrate from the right-click menu, up to the **256 MB** source ceiling every whole-file read on mobile is held to. A larger file is refused with a message naming the operation, which is what the phone can do about it, since exceeding the budget is the operating system killing the app rather than an error the plugin could catch. Preparing an oversized recording for transcription is refused the same way. See [Convert audio format](file-operations.md#convert-audio-format).
- **Manual splitting.** Split an existing recording into fixed-duration parts, within a size the device can hold in memory. See [Splitting](splitting.md).
- **Automatic splitting.** A live recording is saved as fixed-duration part files, each a finished file of its own. See [Splitting](splitting.md#automatic-splitting-during-recording).
- **Crash recovery.** A session the operating system interrupted is offered back on the next launch, with the part files it already wrote and the audio after them. See [Crash recovery on mobile](#crash-recovery-on-mobile).
- **On-demand audio cleanup.** Run the high-pass filter, noise gate, and loudness leveling on an existing file, with tighter size and length limits than the desktop so the app stays within its memory budget. See [Audio cleanup](audio-cleanup.md).
- **Cloud transcription.** Transcribe recordings with the Whisper API, Deepgram, Google Gemini, Mistral Voxtral, or AssemblyAI, with optional LLM post-processing. See [Transcription on mobile](#transcription-on-mobile) below.
- **Recognizing voices.** The two files are added on the phone as well. An iPhone or iPad needs iOS 26 or later: earlier versions have no audio decoder that reads a part of a recording, so only WAV recordings can be listened to there. Not yet tried on a real phone. See [Recognizing voices](transcription-speakers.md#recognizing-voices).
- **File actions.** Audio file info, delete, and delete-and-link all work from the context menu. See [File operations](file-operations.md).

## Platform-specific limitations

The following features are **desktop-only** and do not run in the mobile app. Their settings are shown **greyed out** on mobile, never hidden, so it is always clear why an option is unavailable. A configuration synced from a desktop vault does not break the mobile session - the plugin quietly falls back to what the phone can do.

- **Input device selection.** Phones expose one microphone to the app, so there is no device list to choose from. Recording always uses the system default microphone, and any stored device id is ignored. See [Switching the input device](recording.md#switching-the-input-device).
- **Sample rate selection.** Mobile operating systems fix their own capture sample rate, so the **Sample rate** setting does not apply.
- **Recording channels (mono downmix and channel pick).** The channel-layout options are tied to real multi-channel input devices, which only the desktop platform exposes, so **Recording channels** is unavailable on mobile. See [Recording in mono](recording.md#recording-in-mono).
- **Bit depth.** WAV is recorded through a compressed intermediate rather than as raw PCM on the phone, so the width of a sample belongs to that encoder and the **Bit depth** row cannot be honoured. It stays visible with its stored value, because a vault synced from a desktop machine carries the choice. See [Bit depth](formats.md#bit-depth).
- **Multi-track recording.** Capturing several input devices at once needs the multi-device access the mobile app does not provide. A multi-track configuration synced from the desktop silently records a normal single-track session on the phone. See [Multi-track recording](multi-track-recording.md).
- **Include system audio.** Recording this computer's own output beside the microphone opens two captures at once, which is the same access multi-track recording needs, so the switch is off on the phone and a vault carrying it on records the usual single track there. See [Recording this computer's own output](recording.md#recording-this-computers-own-output).
- **The command line.** The terminal commands the plugin answers exist only where the app has a command line, which is the desktop build. Nothing about a mobile session depends on them. See [Command line](command-line.md).
- **Local whisper.cpp transcription.** The local engine shells out to a native binary, which the mobile app cannot do. Use a cloud engine instead - see [Transcription on mobile](#transcription-on-mobile).

## Crash recovery on mobile

An operating system that needs memory closes a backgrounded app without warning and without giving the app anything to catch, which is exactly what a long recording in the background invites. The plugin answers that by writing the audio to temporary files while it records: every half minute, when the recording is paused, and at once when Obsidian leaves the screen because you switched apps or locked the phone. Those files and every finished part are recorded in `recording-journal.json` next to `data.json` as soon as they are written.

Leaving Obsidian does not stop the recording. If the system lets it run in the background, it goes on into the same file, however often you switch. If the system took the microphone away meanwhile, the plugin says so when you return and saves what was recorded.

When the vault opens again, an interrupted session is offered in a dialog naming its start time, the length of its finished parts, and what holds the recording. **Recover audio** keeps the part files where they are, because a finished part already carries its final name, and puts the temporary files after the last part together into one more file, `...-recovered`. **Discard** deletes both, since on mobile they are the recording you turned down rather than extra output. Each session is answered on its own, and **Decide later** leaves the rest alone and asks again next time.

Only what reached disk can be offered. If the app is ended while it is on the screen, the last half minute or so goes with it. A session ended before anything was written clears itself silently. How the phone's own recorder divides its data decides whether an unfinished file plays to its very end, and this has not been tried on real phones yet. See [Crash recovery](recording.md#crash-recovery) for the full behaviour on both platforms.

## Recording formats and automatic fallback

The **Recording format** dropdown offers only the formats the device can genuinely produce, because both recording support and encoder support are probed at runtime. The two platforms differ in what they record natively:

- **iOS** records **AAC** natively - the `mp4` container, and `m4a`, which is the same container under its audio extension. Other formats are produced by converting that native recording when the file is saved, wherever a working encoder exists.
- **Android** records **Opus** (`webm` or `ogg`) natively, the same as the desktop default.

If the format stored in settings is one the current device cannot record - for example a **WebM** default synced from a desktop vault opened on an iPhone - recording does **not** fail. The plugin falls back to the platform's best recordable format and shows a notice so you know the file was saved in a different format than configured.

Long recordings are handled by **part rotation**, because saving a recording takes memory in proportion to its length. When a part of a mobile recording reaches about **50 MB**, it is written as a complete, self-contained, playable part file (`...-part1`, `...-part2`, and so on) and capture continues seamlessly into the next part. Each part is a valid file on its own, so nothing is lost if the app is interrupted after a part has been written.

The limit is roughly fifty minutes of audio. To get shorter finished files, turn on **Split recordings automatically** under **Settings > Advanced Audio Recorder > Audio splitting**: it rotates a part on the duration you choose. See [Splitting](splitting.md#automatic-splitting-during-recording).

## Transcription on mobile

Transcription works on mobile with the **cloud engines**:

- **Whisper API** (OpenAI-compatible, including Groq)
- **Deepgram** (with speaker diarization)
- **Google Gemini** (with speaker diarization)
- **Mistral Voxtral** (with speaker diarization)
- **AssemblyAI** (with speaker diarization)

Optional [LLM post-processing](llm-post-processing.md) - clean up, summarize, or run a custom instruction over the transcript - also works, because it too calls a cloud provider.

The **Local whisper.cpp** engine is **desktop-only** and is shown blocked on mobile. If a configuration synced from the desktop selects the local engine, a manual transcription reports that local transcription is only available in the desktop app, and **Transcribe after recording** is skipped on mobile with a notice instead of failing. Pick one of the cloud engines under **Settings > Advanced Audio Recorder > Transcription** to transcribe on a phone or tablet. See [Transcription](transcription.md) for the full engine comparison and output options.

## The mobile recording banner

The mobile app has no ribbon icon and no desktop status bar to show that a capture is in progress, so the plugin shows a **floating recording banner** instead. The banner carries a recording indicator, the elapsed time, and a **stop** button, so an active session stays visible and can be stopped from the banner. By default it floats just below the note header, clear of the status bar and of the edge where the system pulls down its notifications, and its stop button is a full-size touch target. The elapsed time follows the system text size, and with reduced motion turned on the recording dot stays red without pulsing. When it covers something you need, drag it to another part of the screen: it snaps to the nearest of six places along the top and bottom edges and stays there for later recordings, and a drag never stops the recording.

![The mobile recording banner with a pulsing dot, the elapsed time 1:23 and a stop button, floating below the note header on a phone](images/mobile-recording-banner.png)

The banner is governed by the **Show recording banner** setting on the **Settings > Advanced Audio Recorder > Mobile** page (default **On**), and its place by **Banner position** right below it, where **Top center** puts a dragged banner back. On the desktop app the ribbon indicator and the status bar already make a recording obvious, so the banner is not shown there. See [Mobile recording banner](recording.md#mobile-recording-banner).

## Getting started on mobile

1. **Install the plugin.** Open **Settings > Community plugins** in the Obsidian mobile app, turn off **Restricted mode** if it is on, tap **Browse**, search for **Advanced Audio Recorder**, then **Install** and **Enable**. This is the same catalogue used on the desktop - see [Getting started](getting-started.md#from-community-plugins).
2. **Grant microphone permission.** The first time you record, the operating system asks to let Obsidian use the microphone - choose **Allow**. If you miss the prompt or capture stays silent, enable microphone access for Obsidian in the phone's system settings.
3. **Record.** Run the **Start/stop recording** command from the command palette (you can also add it to the mobile toolbar for one-tap access, since there is no ribbon icon on mobile). The [mobile recording banner](#the-mobile-recording-banner) appears while the session is live. Tap its stop button, or run the command again, to finish and save.
4. **(Optional) Transcribe.** Enable transcription, pick a **cloud** engine, and add its API key under **Settings > Advanced Audio Recorder > Transcription**. See [Transcription on mobile](#transcription-on-mobile) and the [Record a voice memo or lecture on your phone](use-cases/record-on-mobile.md) walkthrough.

Device-bound settings (the input device and channel layouts) are stored **per platform**, so a vault synced between a desktop and a phone keeps each device's own configuration intact.

## Related pages

- [Recording on mobile](recording.md#recording-on-mobile) - the recording section's mobile notes in full.
- [Record a voice memo or lecture on your phone](use-cases/record-on-mobile.md) - an end-to-end mobile walkthrough.
- [Audio player](audio-player.md) - the enhanced waveform player, markers, chapters, and timecode links.
- [Transcription](transcription.md) - the six engines, diarization, and output formats.
- [Getting started](getting-started.md) - install the plugin and make your first recording.

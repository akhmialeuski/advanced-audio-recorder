# Interface and styling

[Architecture](../architecture.md) › Interface and styling

The plugin builds its interface from Obsidian's components wherever one fits, so it behaves like the app and follows theme changes without code of its own.

- **Icon buttons** (status-bar transport and recording buttons, the mobile banner's stop, the queue's drop button, a marker row's jump/move/delete) come from `ui/iconButton.ts`: native `<button>` elements with Obsidian's `clickable-icon` class, named through `setTooltip`, so keyboard activation and focus rings come from the platform.
- **What the recorder is doing** is shown by `ui/RecordingSurfaces.ts`: the ribbon buttons, the status bar, the mobile banner and the quick note's notice. The status bar has room for one thing, and `statusBarSubject` picks it, in this order: the capture, a quick note, a save running behind them, playback, the transcription updated last. Reports that arrive after the plugin is unloaded show nothing.
- **Volume sliders** share `ui/volumeSlider.ts` over `SliderComponent`, which suppresses the component reporting a value set from code (otherwise a volume pushed from playback would unmute a muted track).
- **Progress** goes through `ui/progressBar.ts` over `ProgressBarComponent`, inside an element with `role="progressbar"` and the value (the component exposes neither). It is the one place a percentage is clamped to a whole 0..100. The status bar builds a progress surface once per state and rewrites it on each report, so the restore button of a minimised transcription keeps focus. The bar sits beside that button, not in it (button content is presentational to screen readers), and the button's `::after` covers the bar so a click anywhere restores the window.
- **Pickers.** `Select audio input device` reuses the fuzzy picker of `ui/ActionTargetModal.ts` (the one the palette uses to ask which recording) and marks the input in use.
- **Jobs without a dialog.** A conversion or split whose dialog was closed, or that the command line started, keeps its progress and **Cancel** in `ui/JobProgressNotice.ts`, a notice that stays until the job ends.
- **Notices with buttons** go through `obsidian/actionNotice.ts`. From Obsidian 1.16.2 it uses the app's own buttons (`Notice#addButton`, not in the typings yet) and plain text, because a phone draws a notice natively only when it holds nothing else. Older apps get a native button styled as a link, since theirs take no focus. Pressing a button takes the notice down, so an owner with more to say shows another: the cancelled job until it has wound up, the silent-channel offer for the recordings that are left.

## Stylesheet

`styles/styles.css` takes colours, font weights, radii, UI text sizes, icon sizes, animation durations and focus rings from Obsidian's tokens (`--color-red`, `--font-bold`, `--radius-s`, `--font-ui-small`, `--icon-s`, `--anim-duration-fast`, a `box-shadow` ring in `--background-modifier-border-focus`). Text inside a setting description or a Reading-view marker row uses the relative `--font-smaller`/`--font-smallest`, so it scales with its container. On mobile the `--font-ui-*` and `--icon-*` tokens follow the system text size. The mobile banner uses the notice's shadow and corners but the theme's surface, since the near-black notice background kills the contrast of the paused dot and focus ring. A `prefers-reduced-motion: reduce` block stops every animation and transition, and states stay readable by colour alone.

`tests/unit/stylesheetTokens.test.ts` and `tests/unit/reducedMotionStyles.test.ts` read the whole sheet: a hardcoded weight, a pixel-sized icon, an outline focus ring or an animation without a reduced-motion counterpart fails the suite.

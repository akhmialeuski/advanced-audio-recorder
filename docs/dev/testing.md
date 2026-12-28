# Testing guide

How this repository's tests are organised, and the rules a new test is expected
to follow. It is a developer document: `docs/` proper is the user manual linked
from the README and from the plugin's settings tab, and nothing here is part of
it.

Everything below is enforced somewhere - by ESLint, by `scripts/layer-check.mjs`,
by `scripts/test-conventions.mjs`, or by `scripts/coverage-diff.mjs`. Where it
is, the section says so.

**A rule about how code is written is an ESLint rule**, reported on the line that
breaks it: one of `eslint-plugin-jest`, or one of this project's own in
`scripts/eslint-local-rules.mjs`, not a test or a script that searches the
sources with a regular expression, which misses a wrapped line and counts a
comment. A new local rule gets the code it must refuse, and the module that is
let off, in `tests/unit/localLintRules.test.ts`. A script is for what no single
file shows: a ceiling over the suite, duplication, coverage.

## 1. Three layers, and what decides which one a test belongs to

| Layer       | Directory            | What it covers                               |
| ----------- | -------------------- | -------------------------------------------- |
| unit        | `tests/unit/`        | One module, its collaborators stubbed        |
| integration | `tests/integration/` | A handful of real modules wired together     |
| e2e         | `tests/e2e/`         | The plugin driven the way Obsidian drives it |

A fourth, small suite runs the built plugin in the real app, see
[§12](#12-the-smoke-suite-the-plugin-in-real-obsidian).

The three layers are Jest projects, declared in `jest.config.mjs`, so a layer can be run on
its own:

```bash
npx jest --selectProjects unit
npx jest --selectProjects integration e2e
```

**The criterion is the import count, not the intent.** A test importing at most
four modules from `src/` is a unit test; one wiring three or more together has
earned the name integration. The overlap at three and four is deliberate - a
test in that band is defensible either way, and the author picks. Outside it
there is no argument to have, and `scripts/layer-check.mjs` (run in CI, or
`npm run test:layers`) fails the build naming the file and its count.

An e2e test loads `src/main.ts` and goes through the plugin's own entry points:
loading it, a registered command, a ribbon click. `tests/e2e/pluginLifecycle.e2e.test.ts`
is the reference.

## 2. One behaviour per test, Arrange / Act / Assert

A test states one thing. If its name needs an "and", it is two tests.

The three phases are separated by a blank line and nothing else - no comments
labelling them:

```ts
it('reports a dragged volume slider', () => {
	const statusBarItem = createStatusBar();
	const state = makePlaybackState();
	renderPlaybackStatusBar(statusBarItem, state);
	const volume = el<HTMLInputElement>(statusBarItem, PLAYBACK.volume);

	volume.value = '0.4';
	volume.dispatchEvent(new Event('input'));

	expect(state.onVolumeInput).toHaveBeenCalledWith(0.4);
});
```

Comments in a test explain _why_ an expectation is what it is - a platform
quirk, a bug the test guards, a contract that reads as surprising. They never
restate what the next line does.

## 3. `createSut`, not `beforeEach` with shared state

A `let sut` assigned in `beforeEach` hides what each test actually starts from,
and makes a test that needs a different starting point either impossible or a
mutation of shared state. Build the subject in a function that takes the
differences as arguments and returns everything the test needs to drive and
observe it:

```ts
function createSut(options: { duration?: number; width?: number } = {}): {
	controller: SeekController;
	seekEl: HTMLElement;
	onSeekToTime: jest.Mock;
};
```

`tests/unit/SeekController.test.ts` is the reference. Where several suites need
the same subject, the factory moves into `tests/helpers/` -
`createRecordingSut` in `tests/helpers/recordingManagerTestKit.ts`,
`fullyPopulatedSettings` in `tests/helpers/settingsFixtures.ts`.

`beforeEach` is for resetting the environment, not for building the subject.

## 4. Naming: third person, the contract in the title

A title says what the code does, in the third person singular, with no `should`:

```
returns the stored value
does not seek while the duration is unknown
End engages the timeline instead of seeking on a live stream
```

`jest/valid-title` is configured with a `mustNotMatch` pattern, so a title
starting with `should` fails `npm run lint`; `local/no-should-template-title`
does the same for a title with a value put into it.

Read as `<describe> <it>`, the pair should be a sentence. `describe` names the
thing or the situation ("pointer seeking", "starting up with an interrupted
session"), `it` names the behaviour.

## 5. Mocks only at the boundaries

Mock what the process cannot own: the network, the file system, the clock,
randomness, the audio hardware, and the Obsidian API. Everything else - this
plugin's own pure functions, its own data structures - runs for real. A mocked
pure function tests the mock.

The Obsidian package ships types and no runtime (`"main": ""`), so
`tests/mocks/obsidian.ts` supplies one, wired in through `moduleNameMapper`.
**Never shadow it** with a local `jest.mock('obsidian', () => ({ … }))`, which
`local/no-shadowed-obsidian-mock` refuses: a partial double silently no-ops
whatever it left out, and the tests that did this were passing against a
`Setting` that rendered nothing. Extend the shared
mock instead (§9), or spread it and swap one export the way
`tests/mocks/modules/obsidianWithCapturingSetting.ts` does.

**A stub answers what the real thing can.** Reach a mocked function through
`jest.mocked(fn)`, never `fn as jest.Mock`: the cast erases the signature, and a
stub answering what the function never would compiles. Vault doubles whose
`createBinary` resolved to nothing had the split's cleanup tested on a branch
the app hardly ever takes. `jest/prefer-jest-mocked` refuses the cast, and
`local/no-untyped-require-mock` refuses `jest.requireMock()` without the type of
the module, whose `any` checks no more than the cast did. When the
type check then refuses a stub, the stub is what is wrong: build the answer with
`createFile`, `createMarkdownView` or `noteReferences`
(`tests/helpers/createApp.ts`), and take a menu handler from `menuHandler`
(`tests/helpers/obsidianMock.ts`), because `Workspace.on` is overloaded and a
spy's calls carry one overload only.

**A parser also reads what the vendor published.** A response body written by the
hand that wrote its parser repeats the same mistake about a field.
`tests/fixtures/vendorResponses/` holds an example from the documentation of each
engine and LLM vendor, read through `vendorBody(name)`, with its source and date;
the one of whisper.cpp follows the code that writes its JSON, which no page shows.
They are documentation examples, not recorded answers; the README there says what
each one leaves out and how to put an anonymised real answer in its place.

Timers, randomness, and platform are switched through helpers, never by
assignment: `tests/helpers/async.ts` (`waitFor`, `drainPromises`, `tick`),
`tests/helpers/platform.ts` (`useMobilePlatform`), `jest.spyOn(Math, 'random')`.

**Wait for the work, never for a number of turns.** Await the promise the code
returns. Where it returns none, `waitFor()` the condition; where nothing is
left to observe, `drainPromises()` runs every started promise chain to its end,
on the real clock or a fake one. Work that waits on a timer needs the clock
moved: `jest.advanceTimersByTimeAsync(ms)`, or `tick()` for a real
`setTimeout(0)`. A count of turns is right only for the awaits the code has
today. ESLint refuses `await Promise.resolve()` as a wait, two yields in a row,
and a yield in a `for` or `for...of` loop.

## 6. Tables for three or more cases of the same shape

Three tests differing only in their input are one `it.each` table. Use the
object form and name the case, so a failure report says which row broke:

```ts
it.each([
	{ name: 'the duration is not yet known', duration: Number.NaN },
	{ name: 'the stream is live', duration: Number.POSITIVE_INFINITY },
	{ name: 'the duration is zero', duration: 0 },
	{ name: 'the duration is negative', duration: -1 },
])('answers nothing when $name', ({ duration }) => {
	const { controller } = createSut({ duration });

	expect(controller.timeAtClientX(150)).toBeNull();
});
```

Add `satisfies { … }[]` after the array when the row type is not obvious from
the values - it catches a typo in a key that would otherwise arrive as
`undefined`.

Two cases are usually clearer written out. A table whose rows need `if`s in the
body is not one table; split it.

## 7. Boundary cases worth a row

For every value a test drives, ask what happens at the edges. The recurring
ones in this codebase:

- **Numbers**: zero, negative, `NaN`, `Infinity`, and the exact min/max of a
  declared range plus one step outside it.
- **Collections**: empty, one element, many, and duplicates.
- **Strings**: empty, whitespace only, and one carrying characters a path or a
  filename cannot.
- **Time**: before the length is known, a live stream, a position past the end.
- **Async**: rejection, a result arriving after the caller was torn down, and
  two calls overlapping.
- **Platform**: mobile as well as desktop for anything touching hardware,
  files, or the status bar.

**Where a statement holds for every input, let the inputs be generated.** What is
written has to be read back, a second load of the settings changes nothing, and
a reader of someone else's JSON never throws: `expectForAll(arbitrary, statement)`
in `tests/helpers/property.ts` checks such a statement on 200 inputs from
[fast-check](https://fast-check.dev). The seed is fixed, so every run checks the
same cases; a failure prints it with the smallest input that still fails. Add
that input as an ordinary test beside the fix. `PROPERTY_SEED=7 npx jest
properties` looks at other cases. Do not restate the implementation as a
property: with no rule to state, a table is the better test.

An error path is a behaviour: assert what the user is told, not only that
something threw.

**Say what a call was made with.** `expect(spy).toHaveBeenCalled()` is the
weakest thing a spy can be asked: it passes for a call with the wrong file, the
wrong path, the wrong marker - every mistake worth catching in code that writes
to the vault. Name the arguments with `toHaveBeenCalledWith`, or the count with
`toHaveBeenCalledTimes` where a second call is the defect (a settings save that
runs twice per edit, a tree rebuilt twice). Counted by
`scripts/test-conventions.mjs`. The negative form is not counted and needs no
apology: "nothing was written" is a strong claim with no arguments to name.

## 8. No mutating shared state

`clearMocks` and `restoreMocks` are on, and Jest 30 applies both before every
test. They cover less than their names suggest:

| What a test did                                 | What the next test finds                      |
| ----------------------------------------------- | --------------------------------------------- |
| `jest.spyOn(object, 'method')`                  | The original method: `restoreMocks`           |
| `jest.replaceProperty(object, 'key', value)`    | The original value: `restoreMocks`            |
| Called a `jest.fn()`                            | An empty call record: `clearMocks`            |
| Gave a `jest.fn()` an implementation or a value | The same one still in place, `...Once` too    |
| Assigned a property directly                    | The assigned value                            |
| `jest.useFakeTimers()`                          | Real timers, but only through `setupAfterEnv` |

`jest.restoreAllMocks()`, which `restoreMocks` stands for, reaches only what
`jest.spyOn` and `jest.replaceProperty` made. Some Jest 29 releases (29.4.3 among them) also reset
every `jest.fn()`, and advice written for those still says so. A module-level
`jest.fn()` whose answer one test changes has to be given its answer in
`beforeEach`, or built inside `createSut`. A test that leaves a property or an
answer changed has made every later test depend on the order it ran in.

Change shared state only through something that undoes itself:

- `jest.spyOn(object, 'method')` for methods.
- `jest.replaceProperty(module, 'key', value)` for module-level values - this is
  what `tests/helpers/platform.ts` wraps for `Platform`.
- A helper that registers its own cleanup, like `installCanvas2dContext()` in
  `tests/helpers/canvas.ts`.

Module state the config cannot reach is reset centrally in
`tests/setupAfterEnv.ts`. If a new piece of mock state needs clearing between
tests, it belongs there rather than in each suite's `afterEach`.

Real timers come back there as well, so a test that calls `jest.useFakeTimers()`
does not undo it, and `jest/no-restricted-jest-methods` refuses one that does. A
suite that wants fake timers in every test installs them in `beforeEach`. Jest
runs a describe's `afterEach` hooks before the file's, and hooks of one level in
the order they were defined, which puts the setup file's first among the
top-level ones. A teardown that has to run on the test's fake clock therefore
goes inside the describe; at the top of the file it runs on the real one.

Order independence is checked, not assumed: CI runs `--randomize`. A failure
under a random order is a real defect in the tests; reproduce it with the seed
the run reports (`npx jest --randomize --seed=<n>`).

## 9. Extending the Obsidian mock

When a test needs an Obsidian API the mock does not model, there are two
options, and the first is usually the better one:

1. **Move the logic out from under the API.** A function taking data and
   returning data needs no mock at all. Files in this repository that do not
   import `obsidian` sit at 98.4% statement coverage; files that do sit at
   96.3%, and the gap is what is awkward to reach through a double.
2. **Add it to `tests/mocks/obsidian.ts`**, for genuine API surface -
   `Vault.process`, a new `Menu` affordance, an event type. Model the behaviour
   the plugin depends on, not the whole API, and record what happened
   (`noticeInstances`, `menuInstances`, `modalInstances`) so tests can assert
   on it. Keep methods tests spy on as _prototype_ methods: turning
   `Modal.open` into an instance `jest.fn` breaks
   `jest.spyOn(Modal.prototype, 'open')`.

    Missing API is not a small thing: `Workspace.getActiveFile` was absent, and
    every file-action command is a checkCallback over it, so no e2e test could
    invoke any of them at all. A journey the suite cannot reach reads as a
    journey nobody wrote a test for.

A plugin is loaded with `loadPlugin()` (`tests/helpers/pluginHarness.ts`) or
`startPlugin()` and unloaded with `plugin.unload()`, never through `onload()`
and `onunload()` directly. The mock `Plugin` is a `Component`, as the real one
is, so `unload()` also releases the events, intervals and callbacks the plugin
registered, in Obsidian's order, and does nothing to a plugin that was never
loaded. Something new that the plugin has to release gets a row in
`tests/e2e/pluginTeardown.e2e.test.ts`.

The mock has its own tests, under `tests/unit/mocks/`. A double complex enough
to be wrong is complex enough to test.

**`npm run typecheck` holds the mock to the published typings**, in two parts,
because the package's `obsidian.d.ts` is the only word on what the app does and
a wrong mock makes every suite over it pass for nothing:

- `tests/tsconfig.mock.json` compiles `src/` with `obsidian` pointing at the
  mock. A member the plugin uses that the mock lacks or types too narrowly is an
  error at the line that uses it. New modules are covered as they are written.
- `tests/unit/mocks/obsidianTypings.types.test.ts` compares every export and
  every member the mock shares with the typings: parameters and result, one
  level deep, and of an overloaded method the last signature. The error names
  what differs, as `Vault.read`.

What the mock has and Obsidian does not is a test hook, such as `vault.seed`. The
second check fails until it is named in `tests/mocks/testHooks.ts`, so an
invented member cannot pass for API, and fails again when a named one is gone.
Neither check says that the mock _behaves_ like the app; its own tests do.

The settings tab is the largest case of this. Obsidian renders a tab from the
definitions `getSettingDefinitions()` returns, and none of that renderer ships
in the `obsidian` package, so `tests/mocks/settingsFramework.ts` stands in for
it. It builds the rows, binds every control to the tab's
`getControlValue`/`setControlValue`, applies the declared validators and the
`visible` and `disabled` predicates, and runs the cleanup a render row returns
when the tab is rendered again or hidden. A test opens the tab the way the user
does and then reads it through the DOM:

```ts
const tab = new AudioRecorderSettingTab(app, plugin);

openSettingTab(tab);

expect(settingNames(tab.containerEl)).toContain('Input device');
```

`openSettingTab` lives in `tests/helpers/declarativeSettings.ts`. After it, the
tab's own `update()` renders again and `hide()` releases the rows, exactly as
they do in the app.

## 10. Assert on the UI, not on its CSS

Rendered UI is read through four helper modules, and tests carry no CSS class
strings of their own:

- `tests/helpers/selectors.ts` - every project class name, grouped by area.
- `tests/helpers/dom.ts` - `el`, `maybeEl`, `allEls`, `control`,
  `clickControl`. `el` throws naming the selector that matched nothing, instead
  of handing back a nullable that `?.` turns into a vacuous pass.
- `tests/helpers/matchers.ts` - `toHaveControl`, `toShowTime`,
  `toHaveMarkerAt`, `toBeDisabledControl`, `toBeActiveControl`, registered
  globally.
- `tests/helpers/settingRows.ts` - reads a rendered settings tab by row name,
  including `rowToggleOn`.

Prefer the accessible name over the class: `control(root, 'Stop playback')`
asserts the control is reachable at the same time as it finds it.

Read a control's state through these too, never off the element directly.
Obsidian's toggle and its active controls are `div`s whose state is a class:
`.checked` on one reads `undefined`, which compares equal to nothing, so
`expect(toggle.checked).toBe(false)` passes however the toggle is set. That is
not hypothetical - it is how an assertion that a row was switched off stayed
green next to a row that was on.

## 11. Coverage, and what to do when the guard fails

```bash
npm test                 # everything
npm run test:coverage    # with coverage, writes coverage/
npm run test:guard       # coverage plus the per-file regression check
npm run test:layers      # the unit/integration boundary
npm run test:conventions # the ceilings on what the suite has too much of
```

`test:conventions` holds what the suite still has some of to a ceiling:
`querySelector` calls and bare `as unknown as` casts in test bodies, and
argument-less `toHaveBeenCalled()`. It counts them with ESLint and fails when a
count creeps above the one the suite currently sits at. The ceilings are lowered
deliberately, in the commit that does the work to lower them. What the suite has
none of is a lint rule instead: the plugin's CSS classes in a test body, `should`
titles, inline mocks shadowing the Obsidian one, DOM extensions written by hand,
timers restored by hand, and waits that count turns.

Two mechanisms guard coverage, and they catch different things.

**Thresholds** (`coverageThreshold` in `jest.config.mjs`) are aggregate floors,
global and per directory. Note the semantics: a file counts in _every_ group
whose path prefix matches it, not only the most specific one, so a file under
`src/player/views/` is counted in `src/player/views/`, `src/player/`, and
nothing else - `global` covers only what no other group matched.
`node scripts/coverage-thresholds.mjs` prints what each group currently reaches.

**The per-file guard** (`scripts/coverage-diff.mjs`) compares every file
against `tests/coverage-baseline.json`. Thresholds are averages: one file losing
fifteen points while another gains them leaves the group flat, and the guard is
what notices. It also fails if the suite shrinks - fewer tests or fewer suites
than the baseline - and if the baseline no longer matches `src/`: a module with
no entry has nothing to be compared with, and an entry whose file is gone guards
nothing. Modules that hold only types are not in Jest's report and need no entry.

So a change that adds, renames or deletes a module under `src/` updates the
baseline in the same commit, and so does one that raises coverage worth keeping:

```bash
npm run test:baseline
```

It runs the whole suite with coverage, adds the new files, drops the deleted
ones, and raises what improved. It never lowers a number: one the run did not
reach is kept, named, and fails the command.

When it fails it names the file and the metric:

```
regressed: src/player/DurationProbe.ts functions: 85.71% < baseline 100.00%
```

Work out which of these it is:

- **A test was deleted or a case was lost in a refactor.** Put the coverage
  back, not the number.
- **A line stopped being reachable because a mock got better.** This happened
  here: a `catch` was only covered because the mock lacked `vault.readBinary`.
  The fix is a test that exercises the path deliberately, never restoring the
  gap in the mock.
- **The code genuinely lost a branch.** Then the baseline moves: edit that one
  number in `tests/coverage-baseline.json` by hand, with the reason in the commit
  message. Only a person lowers it, which is why `npm run test:baseline` will not.

Never lower a threshold to make a run pass. Lowering one is a deliberate act
with an explanation attached.

**Mutation testing** asks what coverage cannot: whether a wrong answer would be
noticed. Every line of `seamDrift.ts` was covered while its median could lose its
sort and no test failed. Stryker changes a module one operator at a time and runs the
suite named after it against each change, in a run of its own for every module, so
that the threshold holds for each and no other suite helps it:

```bash
npm run test:mutation
npm run test:mutation -- src/transcription/seamDrift.ts
```

A change listed as `Survived` is either a case no test states, which gets one, or
a change that alters nothing the module returns, which stays. The modules are
listed in `scripts/stryker.config.mjs`: pure ones whose value is their
arithmetic, each with a suite of the same name in `tests/unit/`. A new module of
that kind joins the list. The run takes a few minutes, so
`.github/workflows/mutation.yml` does it weekly and on demand, not for every pull
request, and it fails below the score the config sets.

**Size and CRAP limits** hold every function in `src/` to a cyclomatic
complexity of 8, five parameters and 50 code lines, every file to 500 code
lines, and every function to a CRAP score of 8, which combines its complexity
with its coverage. `eslint.config.mjs` sets the size limits and enforces them on
every lint and commit, and `CRAP_THRESHOLD` in `scripts/crap-gate.ts` sets the
CRAP limit. Debt older than the gate is
recorded and may only shrink: `.config/eslint-suppressions.json` counts the size
violations per file, and `crap-baseline.json` lists the functions over the CRAP
limit. `scripts/crap-gate.mjs` takes each function's complexity from the ESLint
Node API, which ignores those suppressions, and its coverage from
`coverage/coverage-final.json`. CI runs it after the coverage run, and before
a pull request it runs by hand:

```bash
npm run test:coverage
npm run test:crap
```

A commit that fixes a recorded size violation fails with "There are
suppressions left that do not occur anymore" until the count is lowered, and a
function brought under the CRAP limit stays listed until the baseline is
rewritten. Both are recorded with the change that earned them:

```bash
npx eslint src --prune-suppressions --suppressions-location .config/eslint-suppressions.json
npm run test:crap -- --update-baseline
```

Neither file is edited to admit new debt. A function over a limit is split or
tested instead.

**The Obsidian community review** lints every release from the repository root
with the recommended config of `eslint-plugin-obsidianmd` and its own parser
options, and never reads `eslint.config.mjs`. Two things make that review abort
with "The source code review encountered a fatal error". The first is a file
that no `tsconfig.json` holds, which its type-aware parser cannot place in a
project. The second is a suppressions file at the root, which ESLint loads by
default, where the review's rules leave every recorded suppression unused and
ESLint exits with 2. So `tests/` and `scripts/` each keep a `tsconfig.json`,
the root one includes the build and Jest configs, and the suppressions live
under `.config/`. The project's own lint takes the same recommended set but
narrows each entry to `src/` by intersecting its scope, because some entries only
switch rules off for one kind of file, and widened to `src/` they would switch
them off there. The installed typings are newer than `minAppVersion`, so a call
the oldest supported app lacks compiles; `obsidianmd/no-unsupported-api` is what
refuses it. `scripts/review-scan.mjs` runs the review's lint and fails on
either cause, and CI runs it after the lint:

```bash
npm run lint:scan
```

## 12. The smoke suite: the plugin in real Obsidian

Everything above runs on the mock of §9, which says what we think Obsidian and
Chromium do. `tests/smoke/` asks them. It runs the production build in a
downloaded Obsidian through [WebdriverIO](https://webdriver.io) and
[wdio-obsidian-service](https://github.com/jesse-r-s-hines/wdio-obsidian-service):

```bash
npm run test:smoke
OBSIDIAN_VERSION=latest npm run test:smoke -- --spec tests/smoke/recording.smoke.ts
```

It runs in two versions, one after the other: `earliest`, the `minAppVersion` of
the manifest on the oldest installer, and so the oldest Electron, that opens it;
and `latest`, the newest public app and installer. `OBSIDIAN_VERSION` picks one,
or names a version. The first run downloads about 130 MB for each into
`.obsidian-cache/`. Every run opens a copy of `tests/smoke/vault/` with a profile
of its own, so an Obsidian installed on the machine is not touched. On Linux
without a display it needs `xvfb`, and behind a proxy Node 22 needs
`NODE_USE_ENV_PROXY=1`. A failed check leaves a screenshot in `smoke-failures/`.
Both directories are ignored by git: **never commit Obsidian's files.**

What it checks: the load leaves no error in the console, a setting changed in
its tab survives a restart, a profile's page opens and stays open by the
profile's id, the palette finds a command by its alias, no alias is in the name of a command of Obsidian or ranks above it for any word of such a name, in English or Russian, the number of tracks and the second-pass safeguard are stepped, a list has its filter exactly while it has entries, an embed gets the plugin's player and plays, the
file menu has the plugin's items, the menu of a link tells a moment from the whole recording in Reading view, in the properties and in Outgoing links, the app reads the type of a template's property from its value, a notice with a button holds nothing a phone could not show natively and is pressed from the keyboard, a recording is saved and linked in the
recorder's own format, in WAV and in MP3, a quit and a crash in the middle are
offered for recovery, a recording the system trash refuses stays with its link and
is reported once, an install over settings that were there before asks about them, and disabling and enabling the plugin changes the open
note and board at once and leaves nothing behind.

The files named `*.mobile.ts` run in each version once more, with Obsidian
showing itself as on a phone (`emulateMobile`) and in a window of a phone's
size. They check that a recording ignores the desktop settings a sync brought,
is stopped from the banner and is saved as one file, and that a recording whose
app is ended in the background is offered for recovery. The app is still the
desktop one: the recorder is Chromium's, and a real phone, an iPhone above all,
has to be checked by hand.

The check of a refused trash runs on Linux only, and is skipped in an app before
1.15.1, `earliest` included, which never refuses. It breaks the trash in
`.obsidian-cache/data`, the data directory the suite gives Obsidian instead of
your own. The check of an install is skipped in an app before 1.15.1 too, which
sets no settings aside. The check of the palette's aliases is skipped in an app before
1.16.2, `earliest` included, whose palette does not read them.

The microphone is Chromium's fake one, which beeps once a second. It is a stereo
device, and under voice processing its track says it is mono. The length of a
recording is compared with the time that passed for that reason: every part of a
WAV with a wrong channel count agrees with every other, and only the clock shows
that it plays at half speed.

- **It is small on purpose.** A restart takes seconds. A check belongs here when
  what it proves is the app's answer: an event that fires, a file that is
  indexed, a sound that decodes. A rule of the plugin's own is a Jest test, and
  a bug found here gets one as well.
- **Mocha, not Jest.** `describe` and `it` are Mocha's and `expect` comes from
  `@wdio/globals`, so the directory has its own `tsconfig.json`, which
  `npm run typecheck` runs, and Jest never sees it.
- **A function given to `browser.executeObsidian` runs in the app.** It is sent
  as text, so it cannot use a variable around it; pass values as arguments.
- **Obsidian shows its settings in a window of their own.** Work there goes
  through `inSettings` in `tests/smoke/app.ts`.
- **One error is let through:** starting any AudioWorklet makes Electron's own
  Node log a missing `TextDecoder`, with no plugin installed too.

`.github/workflows/smoke.yml` runs it weekly and on demand, not for pull
requests: it depends on downloads, and it mostly says whether a new Obsidian
broke something.

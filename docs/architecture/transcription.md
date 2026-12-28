# Transcription pipeline

[Architecture](../architecture.md) › Transcription pipeline

`TranscriptionService` (`src/transcription/`) reads the audio, prepares provider-ready payloads, transcribes them through the configured engine, stitches the results onto one timeline, optionally post-processes with an LLM and renders the output. Its `run` is a sequence of steps: plan the request (`runRequest`), send the parts and keep the ledger they are priced in (`runPasses`), settle the speakers (`recognizedSpeakers` listens to them when the settings ask for it, `storedSpeakerNames` applies the names), and make the text (`TranscriptTextPass`: Templater commands, Markdown, the LLM task and the callout about missing parts). `runTranscription.ts` runs it and writes the configured destinations.

## One way to start a run

`RecordingTranscriber` starts every run, from the dialog, the transcription queue and the command line alike. The plugin builds it once with the sidecar store, the session cost tracker, the chapter generator and the speaker recognizer, so no surface can forget one. Around the pipeline it:

- refuses an engine this device cannot run before reading the file.
- adds what the engine billed to the session total, even for a failed or cancelled run.
- starts the chapters the settings ask for after every finished run, under the run's cancellation.
- ends every run in one `TranscriptionRunOutcome`. A finished outcome carries the chapters in progress: the dialog and command line let them finish in the background, the queue waits for them so its paid calls stay one at a time. `runOutcomeNotice` gives the dialog and command line the same sentence.

The Transcribe dialog draws a run and decides nothing about it. `TranscriptionJob` holds the run in flight (progress, elapsed time, cost so far, cancel) and stays the same while the dialog is minimized, `RunDraft` holds the options over the picked preset, `RecordingProbe` measures the recording at most once for the estimate and hands the run the bytes it read, and `runCostView` words the estimate and the session total. Each is tested without a window.

## Top-up of failed parts

`FailedPartRetry` runs beside `RecordingTranscriber`, because it sends only the missing stretches and splices them into the transcript already written. It completes the run's JSON transcript and rewrites every transcript file from it, and `TranscriptNoteTopUp` fills in the notes that run inserted into.

- A note is the only copy of such a transcript and may have been edited, so `spliceTranscriptNote` replaces only the lines whose timecode link lies inside a retried stretch, and only within the section the run inserted (from its heading or callout to the next heading), since the user's text and the translation below also link into the recording.
- The run's notes are told from older ones by the sidecar's `writtenAt` against the failed parts' `recordedAt`. Both are checked before the engine is called, so a top-up with nowhere to write is never billed.
- Its action, `retryFailedParts` (called by every menu, the palette, the panel and the command line), adds the billed cost to the session total, also when the top-up was billed and then failed, and, when any segment was recovered, regenerates chapters in the background. A top-up that completed only a note carries no transcript, so the chapter service reads the recording's outputs itself. Whether the run made chapters is read from the generated chapters the recording holds, since the dialog and command line decide it per run.

## Flow

```mermaid
flowchart TD
    READ[Read audio bytes] --> PREP{Provider reads<br/>container and fits limit?}

    PREP -->|Yes| WHOLE[Send original container untouched]
    PREP -->|No| DECODE[Decode to 16 kHz mono WAV]
    DECODE --> CHUNK[Split into upload-sized / time-bounded parts]

    WHOLE --> PROVIDER{Engine}
    CHUNK --> PROVIDER

    PROVIDER -->|Whisper API| W[Chunked uploads<br/>25 MB per request]
    PROVIDER -->|Deepgram| D[Whole file up to 2 GB]
    PROVIDER -->|Gemini| G[Whole up to 14 MB, or 10-min parts of one upload]
    PROVIDER -->|Voxtral| V[Whole up to 1 GB, split past 3 h or 1 h by model]
    PROVIDER -->|AssemblyAI| A[Job, whole up to 2.2 GB]
    PROVIDER -->|whisper.cpp| L[Local binary, offline]

    W --> STITCH[Stitch parts onto one timeline]
    D --> STITCH
    G --> STITCH
    V --> STITCH
    A --> STITCH
    L --> STITCH

    STITCH --> POST{LLM post-process?}
    POST -->|Yes| LLM[Clean up / Summarize / Translate / Custom / Template]
    POST -->|No| FMT
    LLM --> FMT[Format: JSON / SRT / VTT / TXT]

    FMT --> DEST{Destination}
    DEST --> NOTE[Insert into note]
    DEST --> FILE[Save sidecar file]
    DEST --> BOTH[Note and file]
    DEST --> LINK[Save file + link in note]
```

## Preparing the audio

- **Lazy preparation.** When the engine reads the original container and the file fits its limit, the bytes go untouched, so peak memory stays at the file size. Otherwise the service decodes to 16 kHz mono WAV and splits it into upload-sized or time-bounded parts, each materialized just before upload, so at most one chunk is in memory.
- **Preparation is the only decode.** Each engine declares which containers it reads (`originalContainers`, by MIME type for Gemini, by extension for Voxtral), and `audioPrep` makes every conversion before the first request. Providers only upload what they are lent. This matters because a part is sent more than once (after a refusal the run waits out, and for the advanced second pass), and `decodeAudioData` detaches the buffer it gets: decoding inside a provider once broke the retry after a 503 with "Cannot decode detached ArrayBuffer" ([#136](https://github.com/akhmialeuski/advanced-audio-recorder/issues/136)). The service also refuses to send a detached payload, naming the defect, and logs it behind every retry.
- **Two kinds of duration cap.** Gemini's 10-minute cap is about how much one request answers reliably, so a file goes whole only when its byte size proves it short (`DurationCapCheck.ProvenByBytes`) or its container states a length within the cap. The one-hour cap of Voxtral Transcribe 3 and 3.1 is held the same way, because audio past its context window fails the whole request. The three hours of Voxtral Transcribe 2 are the endpoint's own, so a readable container is sent whole and the endpoint enforces it (`DurationCapCheck.LeftToEndpoint`). A decoded recording has its exact length and is split at the cap.
- **Parts of one upload.** An engine with `clipsUploadedFile` gets the recording's own bytes for every part, plus the stretch it covers (`AudioPayload.clip`). `audioPrep` plans parts from the length the container states (`probeDurationSeconds`, no decode) and falls back to decoding when the length is unknown. The provider uploads once, shares the upload between parts and deletes it in `dispose()` when the run ends. `maxParallelRequests` limits parts in flight, enforced by `runBounded`.

## Engines

| Engine            | Behaviour                                                                                                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whisper API       | 25 MB per request. Larger files are resampled, chunked and stitched. An endpoint declared as diarizing labels speakers per chunk, so labels can differ between chunks.                                                                                                                   |
| Deepgram          | Whole file up to 2 GB, consistent diarization.                                                                                                                                                                                                                                           |
| Gemini            | Up to 14 MB inline in `generateContent`. Longer recordings are uploaded once through the File API and asked for in 10-minute parts cut from the upload (`Part.audioMetadata`), four at a time. Unreadable containers are sent as decoded WAV.                                            |
| Mistral Voxtral   | Whole upload up to 1 GB, consistent diarization. Unreadable containers go as decoded WAV. A decoded recording over three hours is split and stitched. On Transcribe 3 and 3.1 any recording over an hour is.                                                                             |
| AssemblyAI        | Works as a job: uploads up to 2.2 GB in the original container, queues a transcript, polls until it completes within the request timeout, reads segments back as sentences. Every job names Universal-2 as the fallback model, and `runCost` prices it by the model the answer says ran. |
| Local whisper.cpp | Runs a local binary, fully offline.                                                                                                                                                                                                                                                      |

See [Transcription](../transcription.md#engines) and the setup guides under [Use cases](../use-cases/index.md).

## Joining parts

- **Seams.** An engine with `partLeadInSeconds` gets every later part with that much of the previous part. `seamDrift` compares the lines both parts transcribed there (matching openings with `similarity`). When two agree on a drift of 3 seconds or more, `withoutDrift` moves the earlier part's lines back along a ramp to the seam. `joinSeams` then renames each later part's speakers to whoever speaks at the same seconds in the earlier one, pairs one leftover label on each side by elimination, and keeps the shared stretch once, taking the sentence the cut fell in from the part that heard it whole.
- **One part, one runner.** `partRunner.ts` takes a part from its bytes to a result or a recorded failure: retries, the timecode check, subdivision and the usage of every discarded answer. `runPasses.ts` sends the parts of a pass and reports progress, the same for a recording, its second pass and a dictation. A cancel is one error with one rule for telling it from a failure, in `runCancellation.ts`.
- **Stitching.** Successful parts are merged onto the original timeline. A part that overruns the output-token budget is subdivided and retried. A part that fails outright is recorded as missing. The run keeps the good parts and warns.
- **Model-written timecodes are checked.** An engine whose timecodes are JSON fields its model writes declares `estimatesTimecodes` (only Gemini). `partRunner` judges each answer with `partTimeline`: a line starting more than 5 s past the part, or a silent tail over 60 s on any part but the last, sends the part once more (the rejected answer stays in the cost). Lines that only _end_ past the part are trimmed to it by `trimToPart`. If the second answer fails too, lines that start inside the part are kept and the part goes into `failedParts` with the reason, so it is both in the transcript and in the failure record read by the incomplete-transcription callout and the top-up. The recording's end comes from the whole plan, so a top-up of some parts still judges them correctly.

## Speakers, dictation and output

- **A model being shut down is announced, not blocked.** `requestOptions` shows `transcriptionRetirementNotice` before the first request of a run or a quick note, on every run like the notice about dictionary terms left out. The list behind it is described in [Settings](settings.md#retirements).
- **What a list of languages does is a capability.** `ProviderCapabilities.languageList` answers per model: nothing, each segment in its own language, or that only where the model covers the list. `effectiveLanguages`, the note under **Language** and the price (`BilledRunFeatures.multilingual`) all read it, so what is sent, said and billed agree. `switchesBetweenLanguages` tells the two-pass mode whether the engine writes each listed language as spoken; if not, the second pass is held to the language the first settled on.
- **Voxtral bias terms depend on the model.** `voxtralContextBiasTerms` joins words with underscores for Transcribe 2, the way Mistral's examples for it write them, and passes phrases as written to Transcribe 3 and 3.1.
- **Diarization is one gate for the whole run.** The effective diarize flag decides both whether labels are requested and whether returned labels are stripped, so the two can never diverge. Deepgram, Gemini, Voxtral and AssemblyAI diarize natively (`DiarizationSupport.Native`). Whisper API is `DiarizationSupport.Declared`: it diarizes only while the user declares the endpoint returns labels (`EngineDescriptor.endpointDiarization`). whisper.cpp never does (`DiarizationSupport.None`). `providerSupportsDiarization` and `effectiveDiarize` in `capabilities.ts` resolve all three. See [Speakers and diarization](../transcription-speakers.md#speakers-and-diarization).
- **A dictation can be rewritten in its transcription request.** An engine that declares `rewritesInRequest` (only Gemini) takes the quick note instruction in `TranscribeOptions.rewrite` and answers with `WhisperResult.rewritten`. `DictationRunner`, which `TranscriptionService.dictate` runs, uses that when the quick note rewrite engine is the same engine (`sameEngine`) and the dictation fits one part. Otherwise it makes a separate rewrite request. The rewrite rides through the same pass as a transcript, so retries, cost and truncation splitting apply unchanged.
- **A partial answer is an error.** Each wire format maps its finish reasons to one `AnswerEnding` (`answerEnding.ts`): the LLM clients through `assertAnswerComplete`, Gemini transcription through the same table in `geminiShared`. An unknown reason counts as complete. Callers of `runLlmStep` therefore never see a cut, refused or interrupted answer as text.
- **A field an endpoint may refuse has one rule.** `llm/optionalFields.ts` sends it, drops it on a 400 or 422 that names it, and remembers the refusal for the client's lifetime. `llm/chatControls.ts` holds the first guess per vendor: the reasoning effort and whether a temperature goes with it.
- **A JSON answer is described once.** A step that reads JSON (chapters, note template parts) passes an `AnswerShape` in the call's options. `llm/answerSchema.ts` holds the shape and its strict JSON Schema, and `llm/answerFormat.ts` writes it in each vendor's field: `response_format` with a schema for OpenAI and Mistral, `json_object` for DeepSeek, `output_config.format` for Anthropic, `responseJsonSchema` for Gemini. It is an optional field, so the prompt still asks for the same JSON and the tolerant reading stays for a server that refuses or ignores it. A template's shape is built from its parts, and a part format writes its prompt text and its schema from one list of fields. When Claude ends with `schema_enforcement_failed`, `runLlmStep` asks once more without the schema and accounts both calls.
- **One reading of a failed response.** `httpFailure.ts` names the cause, says whether the same request may be sent again and how long to wait, from the status, the headers and the whole body. A per-minute limit and a spent account can share a status and even a message, so the machine-readable fields decide: the vendor's error code, or Google's `QuotaFailure` and `RetryInfo` details. `x-should-retry: false` rules a retry out.
- **One retry rule, one layer.** `retryPolicy.ts` decides which failure is sent again, after how long and how often, for an audio part (`partRunner`) and an LLM step (`runLlmStep`) alike. Timeouts, a gateway's 504 and 524 among them, and dropped connections are never repeated: `requestUrl` cannot stop a request, so it may still be running and billed. A status read of an upload or a job is billed nothing, so `readStatus` repeats it in place, those included, until the job's deadline. Nothing above these two repeats a failed call, and a job of several LLM calls shares one `RetryBudget`, so an outage is waited out once and not once per call.
- **LLM post-processing is best-effort.** A failure falls back to the raw transcript rather than discarding billed work. See [LLM post-processing](../llm-post-processing.md).
- **Output is rendered, then written.** Markdown gets optional `#t=` timecode links. `runTranscription.ts` writes the file and/or inserts into the note per `Destination`. A note open for editing is written through its editor at the cursor. A note in Reading view or not open through `vault.process`, under the recording's embed or at the end. If insertion is the only destination and fails, a sidecar file is written so a finished transcript is never dropped.
- **Only `utils/noteViews.ts` reads `MarkdownView.editor`.** A view keeps a hidden editor in Reading view, and writes to it vanish silently. `findNoteEditor`, `activeNote` and `editorOf` return the editor only in editing mode, so every writer must handle "no editor" through the vault. The `local/no-markdown-view-editor` lint rule fails the build on any other read.

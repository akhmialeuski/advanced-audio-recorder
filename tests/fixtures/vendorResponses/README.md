# Vendor responses

One response body per transcription engine and per LLM format, taken from the
vendor's own documentation, or from the vendor's code where there is none. **None of them is a recorded answer to this plugin**:
nobody has run the plugin against a live account to make these files. They show
that the parsers read the format as the vendor describes it, not that a live
answer looks the same.

Each file says where it came from:

| Field       | Meaning                                                                       |
| ----------- | ----------------------------------------------------------------------------- |
| `origin`    | `documentation example`, or `recorded answer` for a real one                  |
| `source`    | The page it is on                                                             |
| `retrieved` | The day it was taken                                                          |
| `copied`    | Whether it was cut out of a published file or read field by field from a page |
| `note`      | Which example of the page it is, and what the page leaves out                 |
| `body`      | The response body                                                             |

## The files

| File                         | Read by                         | What it does not show                                                                               |
| ---------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `whisper-verbose-json.json`  | Whisper API                     | Words and speakers                                                                                  |
| `whisper-cpp.json`           | whisper.cpp, the offline engine | The system and the model; it is read off the code that writes it, with values from the README       |
| `voxtral-diarized.json`      | Mistral Voxtral                 | The language and the usage; the page prints the segments alone                                      |
| `deepgram-listen.json`       | Deepgram                        | Utterances, and the words after the second                                                          |
| `deepgram-utterances.json`   | Deepgram                        | Everything around the utterances, and the words after the first; the `results` object is added here |
| `assemblyai-transcript.json` | AssemblyAI, the transcript      | `speech_model_used`                                                                                 |
| `assemblyai-sentences.json`  | AssemblyAI, the sentences of it | Speakers                                                                                            |
| `gemini-audio.json`          | Gemini as an engine             | A transcript: the schema of one is the plugin's own, so no vendor page has an answer in it          |
| `openai-chat.json`           | OpenAI and compatible chat      | Reasoning tokens other than zero                                                                    |
| `anthropic-messages.json`    | Anthropic messages              | Thinking blocks                                                                                     |
| `gemini-text.json`           | Gemini as an LLM                | Thinking tokens                                                                                     |
| `mistral-chat.json`          | Mistral chat                    | Content sent as a list of chunks                                                                    |
| `deepseek-chat.json`         | DeepSeek chat                   | Reasoning                                                                                           |

The two Gemini files are the output Google printed in its own cookbook
notebooks. They are Google's examples, not answers to this plugin.

## Replacing one with a real answer

1. Make the request with your own key and a recording made for the purpose, one
   that holds nobody's private speech.
2. Save the body as it arrived. Do not tidy it: a field nobody expected is what a
   real answer is worth having for.
3. Take out what identifies the account or the recording: request, response and
   transcript ids, hashes, file and audio URLs, webhook addresses, names of
   people. Put a value of the same type and shape in its place, so the parsers
   see the same kind of field.
4. Set `origin` to `recorded answer`, `source` to the page of the endpoint,
   `retrieved` to the day of the request, and say in `note` which model and
   options were asked for and what was replaced. Drop `copied`.
5. Update the expectations in `tests/integration/engineVendorResponses.test.ts` or
   `tests/integration/llmVendorResponses.test.ts`, and the table above.

# Tibetan voice

The speaker button reads Tibetan words with the Tibetan voice from Meta AI's
Massively Multilingual Speech project ([facebook/mms-tts-bod](https://huggingface.co/facebook/mms-tts-bod)).
It is a VITS model that reads Tibetan script directly, with no
romanization. The extension never includes it: the reader downloads it in
Options, and it then runs on their computer with ONNX Runtime Web.

## Licence

The voice is licensed CC BY-NC 4.0, so it may not be used commercially. Keep
it free, never part of a paid plan, and keep its credit on the About page,
in `NOTICE` and in `public/licenses/MMS-TTS.txt`.

## The files

`VOICE_BASE_URL` in `src/shared/pack-catalog.js` points to the Hugging Face repository [teahouselanguages/mms-tts-bod-onnx](https://huggingface.co/teahouselanguages/mms-tts-bod-onnx), which holds:

| File | What it is |
| --- | --- |
| `config.json` | The model's config; the extension reads `sampling_rate` (16000). |
| `vocab.json` | Character to token id. |
| `tokenizer_config.json` | `add_blank` and `normalize`, read by `src/core/vits-tokenizer.js`. |
| `model.onnx` | The model, about 114 MB (float32). Inputs `input_ids` and `attention_mask` (int64, `[1, length]`); the first output is the waveform. |

The three JSON files are the originals from `facebook/mms-tts-bod`.
`model.onnx` is the original weights exported to ONNX, for example with
Hugging Face Optimum:

```
optimum-cli export onnx --model facebook/mms-tts-bod mms-tts-bod-onnx/
```

The 8-bit (uint8) copy is about 38 MB but reads 4 to 5 times slower, so the
full model is used.

## Hosting

The files must be served over HTTPS with CORS allowed (Hugging Face does
this). If the host changes, update `VOICE_BASE_URL`, the voice's
`permissions` in `pack-catalog.js`, `optional_host_permissions` in
`manifest.json`, the privacy page and both store listing docs.

A repository that hosts the files should carry a model card naming Meta's
original, the CC BY-NC 4.0 licence and that the weights are unchanged.

## Trying it locally

Serve the four files from a local folder with CORS allowed, then point
`VOICE_BASE_URL` at it and add its address to `permissions` and
`optional_host_permissions` for the test only. In Options, under Tibetan,
choose Download beside the voice, then Listen.

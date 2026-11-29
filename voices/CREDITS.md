# Built-in voices

The voices are computer-generated with Microsoft Azure Speech. Quiet Lines uses clips from the
packs approved for each release.

- English packs use `en-US-JennyNeural`, `en-US-GuyNeural` and `en-US-AndrewNeural`.
- Taiwan Mandarin packs use `zh-TW-HsiaoChenNeural`, `zh-TW-YunJheNeural` and
  `zh-CN-Yunfan:DragonHDLatestNeural` speaking Taiwan Mandarin.

Each pack records its generation and listening review in two files.

- `source.json` lists each clip's text, SSML, voice, Azure pricing tier, date and SHA-256.
- `approved.json` lists the SHA-256 of each approved file. Apart from the exception below, every
  clip's approval comes from a person listening: either to this exact file, or to an earlier take of it whose approval was carried over
  because this file matched it (`scripts/carry_approvals.py` requires the same length within 5 ms,
  waveform correlation at least 0.999 and level within 0.5 dB). The exception is the 130 clips
  added to Jenny and HsiaoChen on 2026-11-29 (the numbers 11–20 and Number play): the owner
  approved them without a listen, and their note says "approved unheard". Each clip's `approval`
  note in `source.json` says which. The hosted build refuses any other file.

These audio files are **not** covered by the repository's MIT licence. They are provided for
playback in this app. Please don't use them to create, train or improve speech synthesis or other
AI models.

To make your own, run `scripts/generate_voices.py` with your own Azure Speech resource. Microsoft
grants use of the output to customers of its paid tier.

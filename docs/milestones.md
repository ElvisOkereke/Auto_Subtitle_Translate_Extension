# Milestones

Wins worth sharing, newest first. Each has the headline, the proof (a number
or what was shown working), and where the evidence lives. Numbers come from
automated runs in a real browser (details: [performance.md](performance.md)).

## 2026-12-09 — Translucent is live: website, accounts and payments

- The website and the subscription service run on one small cloud server:
  landing page, pricing, an account page (sign in with an emailed code, hours
  left, subscribe, manage) and the privacy policy and terms.
- Checked end to end on the live site by an automated browser: pay with
  Stripe's test card, the account turns Premium (about 10.7 hours) within
  seconds, and the real extension then translates a Korean League of Legends
  line with Claude through the live service ("Poppy" right).
- Running on Google Cloud's always-free machine; payments are still in Stripe's
  test mode until launch.

## 2026-11-24 — Renamed to Translucent: "Let the meaning shine through."

- **New name and mark**: Translucent, with a mark where the original caption
  line shows through the translation. Store title "Translucent: Translate
  Audio & Subtitles on Any Video"; the old name was generic among dozens of
  subtitle translators.
- **Store images now show both modes from the real extension**: Subtitles
  mode on a Korean stream, and Audio mode captioning Japanese football
  commentary in English (on-device Whisper, real DeepL), rendered by a script
  from the automated screenshots.
- Fixed on the way: hovering "Stop live captions" in dark mode showed red text
  on yellow.

## 2026-11-21 — Two plans, priced from measured costs

- Standard **$9.99 (~5 hours a month)** and Premium **$19.99 (~10 hours)**,
  both Claude Opus for every line. Each hour is priced from the measured token
  cost ($1.54 per typical hour of video), and budgets are enforced on the server.
- The popup shows hours left, not dollars. When a month's hours run out,
  captions keep coming from Chrome's free built-in translator instead of
  stopping (verified end to end against the real server code).

## 2026-11-21 — Claude translation 42% cheaper per line, measured

- Measured the paid plan (Claude Opus 5.5, every line) on 411 real subtitle
  lines in 5 languages through the extension's own translation code.
- Found prompt caching writing more than it read, and batching that put ~1 line
  in each request. Fixed both: **$3.79 → $2.21 per busy hour of video** at
  list-style prices (−42%), same translations (411/411 every run).
- A cost calculator takes the measured token counts and any price list, and
  models 10 to 10,000 subscribers (`docs/cost-calculator.html`).

## 2026-11-19 — Free translation out of the box (Chrome)

- New users no longer need any key: Chrome's built-in translator, running on
  their computer, is the default. Its language packs download from the setup
  page's one click (Korean: 13 s).
- Measured on the 36-line Korean League benchmark: **about 47%**, level with
  Google (42%) and DeepL line by line (46%), at **~25 ms per line**, free and
  private. Claude with context (89%) stays the paid upgrade.
- Verified end to end in installed Chrome: a fresh profile with no key, the
  setup page's click, then Subtitles mode translated a Korean stream.

## 2026-11-18 — Set up once, captions start in seconds

- On install a setup page asks what you watch, checks the graphics card (with
  steps to turn hardware acceleration on), and prepares everything ahead of
  use: the speech model is downloaded and set up on the GPU, the subtitle
  reader for your language downloaded and warmed up.
- Measured on an RTX 3070 with a wiped shader cache: the setup page took the
  one-time **10 minutes**; Audio mode afterwards loaded the best-accuracy model
  in **7.1 s** (`e2e/tests/perf-setup-gpu.spec.ts`). Before, those 10 minutes
  happened the first time someone pressed Start.
- The popup says when a mode still needs its one-time setup, with a button to
  the setup page.

## 2026-11-18 — Subtitles mode works with the box people actually draw

- Before: subtitles were only read if the box fit the text snugly. A loose box,
  the whole lower half, a box drawn a bit too high or a tall narrow one read
  **0 of 17** subtitles in the browser test.
- Now all 8 box shapes read **14–15 of 15** subtitles in the browser test
  (Chrome + GPU), and **89–94% across 8 hand-labelled videos in 5 languages**
  offline (`e2e/bench/box_robustness.py`), against 0–26% before for most shapes.
- How: OCR reads around the box (text the box cuts off is read whole), picks
  the subtitle out of everything else on screen (stream chat, watermarks,
  sponsor logos, football scorebugs, game HUD), learns each video's subtitle
  text size so game notices ("skill not ready") aren't translated as
  subtitles, and re-reads the box periodically so small text in a big box is
  never missed.
- Also: the large speech model no longer gets killed while it is being set up
  on the GPU for the first time (7.7 min once on an RTX 3070, then 2.7 s).

## 2026-11-16 — Audio captions that land on the words

- **Read-ahead for speech**: on YouTube, Audio mode now decodes the audio the
  player has already buffered, transcribes it ahead of playback and shows each
  caption the moment its words are spoken: 0.02–0.1 s after the speech starts
  in the browser tests (GPU and CPU), instead of 2–4.5 s after it ends.
- **More of what is said reaches the screen**, measured on real YouTube and
  local copies of Korean casting, a Spanish documentary and Japanese football
  commentary: words covered up in all six runs (Japanese from about a third to
  more than half), and the screen has a caption 93–100% of the talking time on
  the local copies.
- **Captions follow the video**: nothing over a paused frame, seeking back
  shows the captions again, YouTube ads and muted previews are ignored, and at
  1.5× or 2× the reading time stays in real seconds.
- The real-YouTube runs found the bugs a demo wouldn't: audio dropped beyond
  YouTube's video buffer, the same audio decoded 159 times, and words lost at
  10 s cuts. Fixed by a sliding window like Whisper's own long-form mode.

## 2026-11-13 — Tested on real YouTube in 5 languages; subtitles you can actually read

- **A real-world benchmark**: 8 YouTube videos with burned-in subtitles in
  Korean, Chinese, Portuguese, Russian and French (League of Legends, football,
  a TV drama), with reference subtitles checked frame by frame. It plays on
  real YouTube by sliding across fresh windows (YouTube stops automated
  playback after ~40 s), using real DeepL and Claude.
- **No more lines vanishing before you can read them**: before the fix, a third
  to a half of the translated lines left the screen early; now none do. Each
  line gets at least 1.5 s, more for long lines, and pausing freezes it.
- **Read-ahead now works on YouTube's other video format (VP9)**: lines ready
  before they appear went from 0% to up to 100% there, and the Claude-only mode
  stopped losing most lines.
- **Small subtitles**: the Chinese football clip went from 28 to 43 of 47 lines
  on real YouTube.
- The benchmark runs 2–3× faster with parallel workers.

## 2026-11-12 — A redesigned popup, in light and dark

- The popup now opens on what you actually do: a subtitle-style **caption bar**
  tells you what's happening in this tab ("Translating Korean subtitles into
  English"), with the two modes, the target language and Screen Translate right
  underneath. Keys, subscription, engine and glossary moved behind one gear.
- **Light and dark mode** (or match the system), including the Screen Translate
  panel drawn on web pages; one bundled, highly legible typeface (Atkinson
  Hyperlegible).
- Every label now says what the button does ("Start live captions", "Use saved
  box", "Translate with: your subscription / your own keys").
- Checked in a real browser by automated tests that screenshot both themes.

## 2026-11-12 — Subscriptions: translation that works out of the box

- Sign in with your email (one-time code) and subscribe — no API keys needed.
  The hosted service runs the same context-aware engine with the project's own
  keys; Stripe handles payment, or a plan can be granted by hand.
- Priced from measured costs: **Standard $9.99/month** (≈ 3–5 hours of
  Claude-quality translation) and **Pro $24.99/month** (Opus, ≈ 4.5–6.5 hours);
  every request is metered against a monthly budget so costs can't run away.
- Bring-your-own-keys still works for heavy watchers.
- Ready to deploy on Google Cloud (Docker image on a small VM with HTTPS, one-command deploy script).

## 2026-11-12 — Context-aware translation: Claude knows what you're watching

- Subtitles are translated **fast then best**: DeepL appears instantly, then
  Claude replaces it with a translation that knows the video (title, channel,
  description) and keeps names consistent with a glossary it learns as it goes.
- League of Legends test: translation quality judged **0.93 vs 0.50 for DeepL**;
  champion names and slang right in **10–11 of 11** lines across runs (DeepL 9/11); every name
  spelled the same way throughout.
- With read-ahead, **93% of lines already had Claude's version before they
  appeared** — on a stream that starts playing at 0:00. First line: 2.9 s
  (was 11.5 s before a latency pass).
- Not just games: Claude beat DeepL on real subtitles of a **LaLiga Clásico
  (Spanish, 83% of lines), an anime episode (Japanese, 67%) and a K-drama
  (Korean, 77%)** in a blind comparison.
- Costs about **$0.006 per subtitle line (~$3.40 per hour of video) with Claude
  Opus 5.5** — the starting point for subscription pricing.

## 2026-11-12 — Translating burned-in subtitles before they appear

- **Read-ahead:** the extension reads the video YouTube has already buffered
  (~30 s ahead), OCRs and translates the subtitles in it, so **29 of 29
  subtitle lines were translated before they appeared on screen**, ~28 s
  early, with zero OCR work during steady playback.
- Works on a real YouTube video (Korean League of Legends stream): 12/12 lines
  shown with 1.8% OCR error within the window YouTube allows automated playback.

## 2026-11-12 — Live burned-in subtitle translation (Subtitles mode)

- Draw a box around the subtitles burned into a video → the English sits right
  on top of the original line, in place, as the video plays.
- **Subtitle appears → English on screen in 0.20 s** (median, Chrome + GPU);
  **0.48 s including a real DeepL round trip**. 29/29 lines shown.
- On-device OCR (PaddleOCR in the browser, WebGPU): **2.3% character error
  rate, 22 ms per frame**, 0 false positives on gameplay frames. Beat Tesseract
  (17.4% error, 17/18 false positives) in our benchmark.

## 2026-11-12 — Translation engine benchmark

- 36 real Korean League subtitle lines, scored against fan-quality references:
  **Claude Opus 5.5 with context 89%**, Sonnet 5.5 82%, DeepL with context 65%,
  DeepL line-by-line 46%, Google 42%, local open models ≤ 15%.
- Finding: giving the translator the neighbouring lines is the single biggest
  quality gain. Context-aware Claude translation is the next piece.

## 2026-11-11 — Live captions for any tab's audio, fully on-device speech recognition

- Whisper runs locally in the browser (no server, no key): **end of speech →
  translated caption in 1.05 s** on GPU.
- Speech model download cut from **971 MB to 209 MB** and inference **5× faster**
  (1.93 s → 0.38 s per clip) with no accuracy loss on the test clips.

## 2026-11-11 — Everything verified by machines, not by hand

- Every feature is tested end to end by an automated real browser with the
  extension loaded: captions from real tab audio, OCR on real video frames,
  real DeepL calls, real YouTube, and Claude grading the translations.

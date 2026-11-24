# Social posts and video scripts: Translucent

Ready-to-post drafts for LinkedIn and X, plus short video scripts. Two
audiences: **people who'd use it** (fans of foreign esports, anime, football,
dramas, language learners) and **recruiters / hiring managers** (who want proof
you can ship hard things). Every number here comes from automated runs in a
real browser ([performance.md](../performance.md), [milestones.md](../milestones.md)).
Replace `[store link]`, `[GitHub link]` and `[demo video]` before posting.

---

## Playbook: what makes these land

- **Lead with the result, not the tech.** The first line (LinkedIn shows ~2
  lines before "see more") and the first 1.5 s of a video decide everything.
  "Korean stream → English subtitles, in place" beats "I built a Chrome
  extension".
- **Native video beats links.** Upload the video directly to each platform.
  On LinkedIn put links in the **first comment**, not the post body (posts
  with outbound links get less reach). On X, put the link in a reply.
- **One number per post.** "0.2 seconds", "28 seconds before it appears",
  "42% cheaper". Specific numbers read as credible; adjectives don't.
- **Show the before.** Two seconds of the untranslated video makes the
  translated version feel like magic. Split-screen or a hard cut both work.
- **Burned-in captions on every video** (most people watch muted), big, high
  in the frame so platform UI doesn't cover them.
- **Post the build story, not just the launch.** Problem → wrong turn →
  measurement → fix is the format that gets engineers and recruiters to
  comment. Bugs found in the real world are gold.
- **Reply to every comment in the first hour.** It's the biggest lever on reach
  for both platforms.
- **Cadence:** launch post, then one post every 3-4 days for two weeks
  (deep dives below), then weekly. Tue-Thu mornings tend to do best on
  LinkedIn; X is more forgiving.
- **For recruiters:** pin the launch post, add the repo and the demo video to
  your LinkedIn **Featured** section, and link
  [project-overview.md](../project-overview.md) as the one-page summary.
  End technical posts with one plain line: "I'm looking for [role] roles,
  DMs open."
- **Footage rights:** short clips for demonstration are common, but game
  streams, broadcasts and anime are copyrighted. Prefer your own recordings,
  Creative Commons videos, or clips from creators who've said yes, and keep
  clips short. Credit the creator.
- **Hashtags:** 3 at most on LinkedIn (#buildinpublic #webdev
  #machinelearning), 1-2 on X, or none.

---

## LinkedIn

### 1. Launch (customers + recruiters)

> Some videos are a wall. A Korean esports stream. A Japanese football broadcast. An anime episode nobody subtitled in your language.
>
> I built Translucent to make that wall see-through.
>
> It's a Chrome extension that translates what people say AND the subtitles on screen, including subtitles burned into the picture, which no browser translator can read.
>
> 🎯 Subtitles: draw a rough box, and the translation appears right over the original line, within half a second of it showing up. On YouTube most lines are translated before they even appear.
> 🎧 Audio: captions for the speech in the tab, landing on the words as they're spoken.
> 🧠 Context-aware: translation that knows the video's title, channel and topic, and keeps names consistent (뽀삐 stays "Poppy", every time).
> 🔒 Speech and subtitle recognition run on your own computer. In Chrome, translation is free out of the box.
>
> Let the meaning shine through.
>
> Try it: link in the first comment. Feedback very welcome, especially if you watch content in a language you don't speak.
>
> #buildinpublic #chromeextension #machinelearning

*First comment:* `Chrome Web Store: [store link] · Code and write-up: [GitHub link]`
*Attach:* the 30-second demo (video script A).

### 2. Deep dive: translating subtitles before they appear (recruiter magnet)

> How do you translate a subtitle before it's on screen?
>
> My Chrome extension, Translucent, reads subtitles that are burned into video pixels and overlays a translation. The naive version is slow: wait for the line, run OCR, call a translation API, draw it. Viewers notice every half-second.
>
> So I stopped waiting for the video.
>
> YouTube's player buffers ~30 seconds ahead through Media Source Extensions. Translucent taps that stream inside the page, decodes the buffered frames with WebCodecs, runs OCR on them on the GPU, and translates each line before playback reaches it.
>
> Results, measured in automated browser tests:
> → Lines translated ~28 s before they appear
> → 29 of 29 lines ready in time
> → 2.3% character error rate at 22 ms per frame (PaddleOCR on WebGPU). I benchmarked Tesseract too: 17.4%, rejected.
>
> The hard parts weren't the models. They were the edges: one SourceBuffer per track, throttled buffers, frames the page could forge (each one is bounded to the buffered range and rate-limited), and ONNX sessions that can't run concurrently.
>
> Stack: TypeScript, Chrome MV3, WebGPU, WebCodecs, MSE, ONNX Runtime Web, Playwright.
>
> I'm looking for [software engineering / ML engineering] roles. DMs open.

### 3. Bug story: what real YouTube found that demos never would

> My test videos all passed. Then I pointed the test suite at real YouTube.
>
> Translucent's Audio mode transcribes speech from the audio YouTube has already buffered, so captions land on the words (0.02-0.1 s after speech starts, down from 2-4.5 s after it ends).
>
> Real YouTube runs, across Korean, Spanish and Japanese, found three bugs no local demo did:
> 1. Audio beyond YouTube's *video* buffer was silently dropped.
> 2. The same audio was decoded 159 times.
> 3. Words were lost at 10-second cuts.
>
> The fix borrowed from Whisper's own long-form mode: a sliding window. Captions now cover 93-100% of the talking time on the test videos.
>
> Lesson: if it only works on your fixtures, it doesn't work. Every change in this project has to pass ~70 browser tests that drive a real Chrome with the extension loaded.
>
> #buildinpublic #webdev #testing

### 4. Product + cost engineering: 42% cheaper per line

> Paid translation in Translucent uses Claude with the video's context. Before pricing it, I measured what it actually costs.
>
> 411 real subtitle lines, 5 languages, through the product's own code. Two surprises:
> → Prompt caching was writing more than it read (a cache breakpoint on per-request text costs a write every request).
> → "Batching" was putting ~1 line in each request.
>
> Fixed both: $3.79 → $2.21 per busy hour of video (−42%), identical translations.
>
> That number set the plans: Standard $9.99 (~5 hours/month), Premium $19.99 (~10 hours), with Chrome's free built-in translator taking over when the month runs out, so captions never just stop.
>
> Measure before you price.

### 5. The rename (short, human)

> Naming is hard. My extension was called "Auto Subtitle Translator", accurate, forgettable, and one of dozens.
>
> New name: **Translucent**. A translucent surface lets light through. Translucent lets the meaning of a video through, whether it's in the speech or burned into the picture.
>
> Let the meaning shine through. ✨
>
> (Before/after icon in the image. Which name would you have picked?)

*Attach:* old icon → new icon side by side, the promo tile.

---

## X

### Launch thread

1. Some videos are a wall: a Korean stream, a Japanese match, an anime nobody subtitled.
   I built Translucent, a Chrome extension that makes the wall see-through. 🧵 [demo video]
2. It reads subtitles *burned into the pixels*, which browser translators can't see, and puts the translation right over them, within half a second of the line appearing.
3. On YouTube it goes further: it decodes the video the player has already buffered and translates lines ~28 s *before* they appear. 29/29 ready in time.
4. No subtitles at all? Audio mode captions the speech in the tab, landing on the words as they're spoken.
5. With Claude, translation knows what the video is about (title, channel, topic) and keeps names consistent. 뽀삐 is "Poppy", every line.
6. OCR and speech recognition run on your GPU, in the browser. In Chrome, translation is free out of the box.
7. Let the meaning shine through. Try it: [store link]

### Single posts (rotate these)

- POV: you found the perfect video and it's in Korean. [8 s clip: before → after]
- My Chrome extension translates subtitles 28 seconds before they appear on screen. Here's how: [link to post 2 / thread]
- Tesseract: 17.4% character errors. PaddleOCR on WebGPU in the browser: 2.3%, 22 ms a frame. Benchmarks over vibes.
- Real YouTube found a bug my fixtures never did: the same audio decoded 159 times. Test against reality.
- Prompt caching tip from measuring 411 real lines: never put a cache breakpoint on per-request text. −42% cost, same output.
- Renamed my extension from "Auto Subtitle Translator" to "Translucent". Let the meaning shine through. ✨

---

## Short video scripts

Vertical 9:16 for TikTok / Reels / Shorts, 15-45 s. Square or 16:9 crops for
LinkedIn and X. Record the screen at 1080p+, zoom in during editing so text is
readable on a phone. Captions burned in.

### A. "The wall" (launch demo, 30 s): customers

| Time | Screen | On-screen text / voice-over |
|---|---|---|
| 0-2 s | Korean esports stream with Korean burned-in subtitles, no translation | **"I can't read any of this."** |
| 2-5 s | Click the Translucent icon, drag a rough box over the subtitles | "So I built something that can." |
| 5-12 s | English appears over the Korean line, video keeps playing, several lines go by | "It reads subtitles burned into the video, and translates them in place." |
| 12-20 s | Cut to Japanese football, Audio mode on, English captions under the commentary | "No subtitles? It listens and captions the speech." |
| 20-26 s | Quick montage: anime, Spanish football, a drama (licensed / CC clips) | "Any video. Any language." |
| 26-30 s | Promo tile: icon + "Translucent — Let the meaning shine through." | "Translucent. Link in bio." |

*Hook tip:* open on the most confusing-looking frame (dense Korean text over
action). Loop-able ending: cut from the tile back to the first frame.

### B. "Before it appears" (20 s): engineers + recruiters

| Time | Screen | Text |
|---|---|---|
| 0-2 s | Split screen: video left, the debug panel's read-ahead list right | **"This subtitle hasn't appeared yet."** |
| 2-8 s | Highlight an English line in the list with a countdown (28 s → 0) | "But it's already translated." |
| 8-14 s | The line hits the screen, translation is instantly there | "My extension decodes YouTube's buffer ahead of playback." |
| 14-20 s | Text cards: "WebCodecs · WebGPU OCR · 29/29 lines on time" | "Translated before you see it." |

### C. "Name that bug" (30-45 s, talking head + screen): build-in-public

1. **Hook (0-3 s), face to camera:** "My tests passed. Then I tried real YouTube."
2. **Problem (3-15 s), screen:** captions missing mid-sentence; overlay "Words lost every 10 seconds".
3. **Twist (15-25 s):** "Turns out I was decoding the same audio 159 times." Show the counter.
4. **Fix (25-38 s):** animate a sliding window over a waveform. "Same trick Whisper uses for long audio."
5. **Payoff (38-45 s):** captions landing on the words. "Test against reality, not your fixtures."

### D. "60-second architecture" (LinkedIn, 16:9): recruiters

Voice-over with a simple animated diagram (one box at a time):
tab audio → on-device speech recognition (Whisper, WebGPU) → translation
(Chrome built-in / DeepL / Claude with video context) → overlay;
video frames → subtitle detection → OCR (PaddleOCR, WebGPU) → same
translation → overlay in place. End card: the numbers (0.2 s subtitle to screen, 2.3% CER,
~28 s read-ahead, 0.02-0.1 s caption latency, ~70 browser tests in one
verify gate), your name and "open to [role] roles".

### E. "Reaction" format (15 s): reach

Film yourself watching a foreign clip, visibly lost, then flip Translucent on
and react to what the commentator was actually saying. Works best with a
funny or dramatic line. Pin a comment asking "what should I translate
next?" and turn the replies into follow-up videos.

---

## Profile checklist (recruiters)

- LinkedIn headline: "Software engineer · built Translucent, real-time video translation in the browser (WebGPU, on-device ML)".
- Featured: demo video, GitHub repo, [project-overview.md](../project-overview.md).
- Experience/Projects entry: three bullets with numbers (OCR 2.3% CER at 22 ms/frame; read-ahead ~28 s, 29/29 lines on time; −42% translation cost from measurement).
- Pin the launch tweet; link the repo in the X bio.

# Rebrand to Translucent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the product to Translucent with a new mark, store copy and regenerated images.

**Architecture:** String and asset changes only. The mark is one SVG; a
Playwright script renders the PNG icons, promo tile and store screenshots from
it and from the docs screenshots, so the images are reproducible.

**Tech Stack:** Chrome MV3, TypeScript, Playwright, Jest.

**Spec:** `docs/superpowers/specs/2026-11-24-rebrand-translucent-design.md`

## Global Constraints

- Name: `Translucent`. Tagline: `Let the meaning shine through.`
- The store shows the manifest `name`, so manifest `name` = `Translucent: Translate Audio & Subtitles on Any Video`; `short_name` and `action.default_title` = `Translucent`.
- Manifest description (≤132): `Context-aware translation of what's said and what's on screen, even burned-in subtitles. Let the meaning shine through.`
- Never touch `dist/`: `BUILD_OUT=e2e/.cache/<name>` and `E2E_DIST=...`.
- Keep `ast-` prefixes, storage keys, repo URLs.

## Review Focus

1. Manifest `name` over 75 chars or description over 132 → store rejects: unit test asserts lengths.
2. The 16 px icon must still read as a caption bar: look at the rendered PNG.
3. Popup header must not wrap at 360 px with the new wordmark: check the E2E popup screenshot.
4. Dark theme mark contrast: check `popup-dark` screenshot.
5. Leftover old name in user-visible text: unit test greps shipped HTML/manifest/server strings.

---

### Task 1: Brand test

**Files:** Create `src/__tests__/brand.test.ts`

- [ ] Test: manifest `name` === `Translucent: Translate Audio & Subtitles on Any Video`, length ≤ 75; `short_name` and `action.default_title` === `Translucent`; description length ≤ 132 and contains `burned-in subtitles`; `popup.html`, `welcome.html`, `src/debug/debugPanel.ts`, `server/src/{auth,billing,config}.ts` contain no `Subtitle Translator` and the HTML files contain `Translucent`.
- [ ] Run `npx jest src/__tests__/brand.test.ts`: FAIL.

### Task 2: Strings

**Files:** manifest.json, package.json (+ lock name), popup.html/css, welcome.html/css, src/debug/debugPanel.ts, server/src/{auth,billing,config}.ts, scripts/package_store.py (zip `translucent-<version>.zip`), store/listing.md, README.md, CLAUDE.md, docs/{launch-guide,launch-plan,privacy,project-overview}.md

- [ ] Replace names; listing copy rewritten around audio + subtitles + context-aware translation and the tagline.
- [ ] Task 1 test passes; server tests pass (`npm run server:test`).

### Task 3: Mark and images

**Files:** icons/icon.svg, popup.html + welcome.html inline mark, popup.css/welcome.css mark classes, create `scripts/brand-assets.ts`, outputs icons/icon{16,32,48,128}.png, store/promo-440x280.png, store/screenshot-{1,2,3}-*.png

- [ ] Mark: dark rounded frame; faint white line (original) behind and offset up-left; yellow line (translation) in front, translucent so the overlap shows.
- [ ] `npx tsx scripts/brand-assets.ts` renders all PNGs; look at each.
- [ ] Docs screenshots: `npx playwright test --project=docs` with `E2E_DIST`, convert to webp as before.

### Task 4: Verify, milestones, commit

- [ ] type-check, lint, unit, e2e (against `E2E_DIST`), live.
- [ ] `docs/milestones.md` entry; commit.

### Task 5: Social content

- [ ] `docs/social/launch-posts.md`: LinkedIn + X posts and short video scripts for customers and recruiters (no "AI-assisted" framing).

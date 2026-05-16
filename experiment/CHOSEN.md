# Phase 0 outcome — stealth stack chosen

**Date**: 2026-05-14
**Result**: Probe 1 passed 5/5. Probes 2–5 not required.

## Winning configuration

- **Library**: [`patchright`](https://www.npmjs.com/package/patchright) `^1.59.4`
  (drop-in Playwright fork). Bundled Chromium build:
  Chrome for Testing 147.0.7727.15 (playwright chromium v1217).
- **Context**: `chromium.launchPersistentContext()` with a per-probe
  `user-data-dir` under `experiment/profile/<name>/`.
- **Mode**: headed, `viewport: null` (use real Chromium default).
- **No humanization layer needed** for Zillow building pages.
- **No CAPTCHA solver needed**.
- **No proxy needed** — home IP worked on first try.
- **Pacing**: `domcontentloaded` → 10s dwell → 30–60s gap before next URL.

## Evidence

`experiment/runs/2026-05-14T16-43-40-984Z/probe1/`:

| # | URL | HTTP | CAPTCHA | Title | bedroom tokens found |
| - | --- | ---- | ------- | ----- | -------------------- |
| 1 | the-eliot-on-ocean | 200 | no | Eliot on Ocean - 660 Ocean Ave Revere MA (8 units available) | 1/2/3 Bed |
| 2 | mosaic-lynn | 200 | no | Mosaic - 75 Baldwin St Lynn MA (17 units available) | studio / 0 Bed |
| 3 | the-harlo | 200 | no | The Harlo - 1350 Boylston St Boston MA (13 units available) | 0/1/2 Bed |
| 4 | the-viridian | 200 | no | The Viridian - 1282 Boylston St Boston MA - Unclaimed | Studios |
| 5 | 65-east-scott | 200 | no | 65 East Scott - 65 E Scott St Chicago IL (2 units available) | 1/2 Bed |

DOMs 3–4 MB each, screenshots show full Zillow listings with photos,
addresses, and unit lists. No PerimeterX / Imperva challenge surfaced.

## Caveats / things we did not stress

- One sequential run. Repeat behavior over days, parallel runs, and longer
  sessions still unverified.
- Profile is now warm — a cookie-less rerun may behave differently. If we
  need cold-start robustness, re-test by deleting `experiment/profile/probe1/`.
- Only one site (Zillow). Other targets may need humanization, the
  press-and-hold solver, or a residential proxy. The probe code is staged
  so we can drop those in as needed.
- We did not test against `https://bot.sannysoft.com` or CreepJS; the
  acceptance bar was a real target (Zillow), which is stronger evidence.

## What this unblocks

The main app architecture (separate plan):

1. CLI entry: URL / `--urls` / `--file`.
2. Page-type system: `page-types/<name>/{instruction.md, url-patterns.json, schema.json}`.
3. Browser layer: lift `experiment/lib/browser.ts` into `src/browser/launch.ts`.
4. Agent loop: Claude Agent SDK, tools = navigate / getDom / click / type /
   scroll / extract / submit, with Sonnet 4.6 as default.
5. Output: JSONL.

## Fallback plan if a future target fails

Drop in, in order:
1. Probe 2 — humanization (ghost-cursor warmup, dwell, scroll).
2. Probe 3 — in-browser press-and-hold solver.
3. Probe 4 — CapSolver fallback (`CAPSOLVER_KEY` env var).
4. Probe 5 — residential proxy (`JOBSIMPLE_PROXY_URL`).

Each is additive; we don't have to revisit Phase 0 unless Patchright itself
gets detected.

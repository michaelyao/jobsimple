# jobsimple

Agent-driven webpage automation CLI + admin webapp.

The core idea: a Claude agent drives a real (stealth-patched) browser
based on free-form markdown instructions per page-type. New site →
new page-type folder, no code change.

## One unified runtime

`npm run start -- <url>` runs everything: the agent attempts to fill the
form autonomously, asks you in the terminal when it doesn't know what to
do, and folds every answer back into durable knowledge at the end of the
run. Page-types accumulate knowledge across runs. You don't author a
page-type upfront; you let the agent ask the questions, and the
synthesizer turns your answers into the page-type.

```
npm run start -- "https://jobs.ashbyhq.com/<co>/<id>/application"
[start] page-type matched: ashby-application-fill
[start] agent running...

? I see a field "What's your target hourly rate?" — not in person-data.
   [type answer / "skip" leaves field empty / "later" stops so you can finish in the browser]
> $35/hour, matching the posted range.

[start] form filled. taking screenshot. NOT clicking Submit (rule R1).
[start] synth: appended 1 entrie(s) to Q&A.txt
[start] done in 1m 47s. ready for your manual review + Submit.
```

When you point it at a URL whose ATS isn't known yet (no `page-types/<x>/`
matches), jobsimple boots a built-in `unknown-form-fill` strategy. The
agent asks more questions, fills the form best it can, and the
end-of-run synth **creates a new page-type folder** from what was
learned. Next run on that ATS, the page-type matches and the agent asks
far less.

Reserved replies you can type:
- `skip` — leave the current field empty, agent continues.
- `later` — agent stops, you finish in the open browser.
- anything else — passed to the agent verbatim, and (if classified as a person-fact or page-mechanic) saved durably.

**Preview-fill (approval gate).** Before any keystroke into the form, the agent
calls `propose_fill_plan` with the COMPLETE list of intended fills — every text
field, every upload, every radio click, every ask_human it anticipates. You see
a numbered plan in the terminal and type `y` to approve or `n` to reject. After
approval, the agent executes. One approval covers the whole run; refs shifting
mid-execution (e.g. after upload) don't re-prompt. See
[`product_requirement/architecture.md`](product_requirement/architecture.md)
for the full design rationale.

### What's persisted at end of run

| Where | What |
| --- | --- |
| `page-types/<name>/instruction.md` | new strategy steps or rules for THIS ATS (page-mechanic answers) |
| `page-types/<name>/url-patterns.json` | created when bootstrapping a new ATS |
| `person-data/Q&A.txt` | new facts about you (compensation, EEO answers, citizenship, custom Q&A) |
| `.instruction.md.bak-<stamp>` | backup of the previous instruction.md before update |

Auto-commit always writes; rollback is manual via the .bak files.

### Proxy mode (separate, for the admin webapp)

`npm run proxy` exposes claude over HTTP so the dockerized admin webapp
can call it from inside the container (which has no `claude` CLI). This
is unrelated to scraping and only matters if you're running the admin
webapp.

## Architecture

```
┌─ HOST ──────────────────────────────────────┐    ┌─ DOCKER (admin) ────────────────┐
│  jobsimple proxy   (claude over HTTP, :8801)│◄───┤  admin webapp        (:7777)    │
│  jobsimple start   (CLI: Patchright + claude│    │   - page-type editor            │
│                     + MCP, runs the agent)  │    │   - AI authoring helper         │
│  ~/.claude/        (subscription OAuth)     │    │  volumes:                       │
│  page-types/       runs/   profiles/        │    │   ./page-types → /app/page-types│
└─────────────────────────────────────────────┘    │   ./runs (ro) → /app/runs       │
                                                   └─────────────────────────────────┘
```

The container is intentionally a **pure web frontend onto the file
system**. No `claude` CLI inside, no `~/.claude` mount, no Patchright.
All the real work happens on the host.

## Quick start

Prereqs: Node 24+, `claude` CLI installed and logged in (subscription
auth in `~/.claude`), Docker.

```bash
# 1. install host deps and the Patchright Chromium build
npm install
npx patchright install chromium

# 2. start the claude proxy on the host (needed by the admin webapp)
JOBSIMPLE_PROXY_TOKEN=$(openssl rand -hex 16) npm run proxy

# 3. in another terminal: start the admin webapp
JOBSIMPLE_PROXY_TOKEN=<same token as above> docker compose up admin

# 4. open the admin
open http://127.0.0.1:7777
```

Use the admin to create or refine a page-type folder. The AI helper
reads your raw draft, cleans it up, asks clarifying questions, loops
until the instruction is ready. "apply to editor" copies the cleaned
draft into the form; Save writes `page-types/<name>/instruction.md`
and `page-types/<name>/url-patterns.json` on the host.

Once a page-type exists, run the agent from the host (NOT from the
container):

```bash
npm run start -- "https://example.com/some-url"
npm run start -- --file urls.txt --out results.jsonl
```

## CLI reference

```
jobsimple <url>                 single URL
jobsimple --urls a,b,c          comma-separated list
jobsimple --file path.txt       one URL per line; '#' for comments
jobsimple --goal "..."          override page-type default goal for the run
jobsimple --out path.jsonl      write JSONL to file (default: stdout)
jobsimple --auto-classify       accept LLM classifier output without prompting
jobsimple --skip-unmatched      skip unmatched URLs without classifying
jobsimple --match-only a,b      only consider these page-types
jobsimple --headless            run browser headless (default: headed)
jobsimple --no-gap              skip the 30–60s gap between URLs (dev only)
```

## Page-type folder

```
page-types/<name>/
  instruction.md       # required — markdown the agent reads as system prompt
  url-patterns.json    # required — array of regex strings
  examples/*.json      # optional — sample outputs shown to the model as few-shot
```

The admin webapp manages the first two; examples are added by hand.

## Archiving to x8note

For pages that expire (job postings, listings that get pulled, news articles
behind eventual paywalls), jobsimple can save a markdown copy of each
scraped page to your [x8note](https://github.com/your-org/x8note) instance
in addition to the structured JSONL output.

**Current focus**: jobsimple is focused on job-application form-fill.
The only shipped page-type is `ashby-application-fill`, which sets
`archive: false` because the agent calls `archive_page` in-flow on the
Overview tab (lands the job description in x8note's `jobdescription`
notebook before filling). New form-fill page-types should follow the
same pattern.

### Two endpoints, two modes

- **Default — `/api/save-article`** (no auth needed). The server downloads
  image URLs and re-hosts them on x8img, so the archive stays whole even
  after the source page goes dark. Dedupes by source URL. Saves to the
  fixed "articles" notebook.
- **`/api/notes`** (requires `X-API-Key`). Used when a page-type sets
  `archiveNotebook:` in its frontmatter *and* `X8NOTE_API_KEY` is set in
  your env. Lets you pick the notebook, add keywords, and set
  `content_type`. No server-side image upload.

### Env vars

```
X8NOTE_BASE_URL   # default: https://note.studiox8.com
X8NOTE_API_KEY    # required for /api/notes route; obtain via POST /api/auth/generate-key
```

### Per-page-type frontmatter

```yaml
---
defaultGoal: ...
archive: true                     # or false to opt out
archiveNotebook: jobs             # optional — switches to /api/notes
archiveKeywords: [jobs, scraped]  # optional — only used with /api/notes
archiveContentType: article       # optional — only used with /api/notes
archiveEmbedData: frontmatter     # frontmatter | fenced | none (default: frontmatter)
---
```

`archiveEmbedData` controls whether the structured `data` extracted by the
agent is embedded inside the archived markdown — and where:
- `frontmatter` (default): as YAML at the top of the note, under
  `jobsimple_data:`. x8note parses it natively.
- `fenced`: as a JSON code block under `## Extracted data` at the bottom.
- `none`: no embedding — markdown only; structured data stays in the JSONL.

### CLI flags

```
--archive                        # force on (overrides page-type setting)
--no-archive                     # force off
--archive-notebook <name>        # override notebook (forces /api/notes path)
```

### JSONL field

Successful archive:
```json
"archive": {
  "endpoint": "save-article",
  "noteId": "2026-05-14-...",
  "noteUrl": "https://note.studiox8.com/notes/2026-05-14-...",
  "duplicate": false,
  "imagesUploaded": 3
}
```

Failed archive (doesn't change overall URL status):
```json
"archive": { "endpoint": "save-article", "error": "..." }
```

### Prerequisites

For `/api/save-article` to actually re-host images, the x8note server
needs `X8IMG_*` env vars (`X8IMG_JWT`, `X8IMG_API_ENDPOINT`,
`X8IMG_UPLOAD_64BASE`) pointing at a running x8img instance. Without
them the note still saves but `imagesUploaded` will be `0` and image
links remain as-is.

## Stealth

The stealth recipe is locked at
[`experiment/CHOSEN.md`](experiment/CHOSEN.md): `patchright ^1.59.4`
with a persistent user-data-dir, headed Chromium, no humanization
layer needed for Zillow. If a future target site fails, add the
fallback probes (humanization → press-and-hold solver → CapSolver →
residential proxy) one at a time per
[`experiment/`](experiment/).

## What's in this repo

```
src/                  # host code: orchestrator, browser, MCP, claude driver, CLI
src/proxy/            # jobsimple proxy (host-side claude over HTTP)
admin/                # dockerized admin webapp (Hono + HTMX)
page-types/           # page-type configurations (instruction.md + patterns)
experiment/           # Phase 0 stealth verification (Probe 1, evidence)
docker-compose.yml    # admin service definition
```

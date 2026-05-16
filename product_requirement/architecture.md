# jobsimple architecture — the agent loop

## TL;DR

jobsimple is one Node process (the "orchestrator") that launches a stealth-patched headed Chromium and spawns `claude -p` as a subprocess. claude -p drives the browser through a 15-tool MCP server hosted in-process by the orchestrator. The orchestrator itself is thin plumbing: it builds the system prompt, handles human-input prompts in the terminal, runs an end-of-run synth, and keeps the browser open for human review.

**The LLM agent is the conductor; the orchestrator is the stage crew.**

## Why agent-loop (not pipeline)

A natural-sounding alternative is a pipeline architecture:

1. App reads the DOM
2. App calls an LLM: "list every field + its label"
3. App calls an LLM: "match each field to person-data"
4. App loops over the resulting plan and fills via MCP

That pipeline breaks on real forms because:

- **Tabs / Overview / Application** require mid-flow navigation. The agent needs to click the Overview tab, archive the description, then click back to Application, then fill. The pipeline can't gracefully insert this.
- **Resume upload shifts refs** for everything below. A "fill plan" computed before upload becomes stale before it executes.
- **Modals** (cookie banners, captchas, region pickers) appear non-deterministically and need dismissal.
- **Wizard / multi-step forms** (some Workday flows) span multiple pages with state.
- **EEO sections** use custom widgets that don't show up as `<input>`. Visible labels are clickable text; the "field" abstraction doesn't fit.
- **Self-rating MCQs** ("Rate your experience with X") need mid-fill human input via `ask_human`. The pipeline can't do this gracefully — it would have to batch-ask before any fill, then commit blindly.
- **Conditional fields**: "If you selected Yes, please describe…" appears only after the radio is clicked. Pipeline doesn't model this.

An agent loop handles all of it naturally: agent sees the page, decides one tool call, sees the result, decides the next. No predetermined plan; each step informed by the previous result.

## Components

```
┌─ Node process (one per `npm run start`) ──────────────────────────────┐
│                                                                        │
│  src/cli.ts                                                            │
│    └─ orchestrate() ── src/orchestrator.ts                            │
│         │                                                              │
│         ├─ launchBrowser()       (Patchright headed, persistent dir)   │
│         ├─ readPersonData()      (Q&A.txt + text version.txt as TEXT)  │
│         ├─ buildSystemPrompt()   (framework + instruction.md + person) │
│         ├─ startMcpEndpoint()    (in-process MCP server, 15 tools)     │
│         ├─ readline askPrompt    (handles ask_human → terminal)        │
│         ├─ readline planPrompt   (handles propose_fill_plan → terminal)│
│         ├─ runOneUrl()           (spawn `claude -p`, wait for submit)  │
│         ├─ runEndOfRunSynth()    (one chatOnce call — updates docs)    │
│         └─ rl.question (close)   (keep browser open for human review)  │
│                                                                        │
│  spawned subprocess: claude -p                                         │
│    └─ the agent loop                                                   │
│         while not done:                                                │
│           model thinks                                                 │
│           model emits tool_use (snapshot, click, type, etc.)           │
│           MCP server executes against browser                          │
│           result returned                                              │
│         model calls submit()                                           │
│                                                                        │
│  Patchright headed Chromium                                            │
│    └─ profiles/main (persistent, stealth-patched)                      │
└────────────────────────────────────────────────────────────────────────┘
```

Per-URL flow:

1. Orchestrator launches the browser.
2. Orchestrator matches URL → page-type folder.
3. Orchestrator builds the system prompt:
   - FRAMEWORK_PROMPT (the rules every page-type sees)
   - `page-types/<name>/instruction.md` (page-type-specific strategy)
   - Injected `# Person data` section (Q&A.txt + text version.txt verbatim)
   - Absolute path of the resume PDF
4. Orchestrator spawns `claude -p` with that system prompt + MCP server config.
5. Agent runs autonomously, calling tools one at a time:
   - `snapshot` → structured DOM (deterministic, NOT an LLM call)
   - `click`, `type`, `upload`, `click_text`, `archive_page`, `ask_human`, `propose_fill_plan`, …
6. Agent eventually calls `submit({filled: true, ...})`.
7. Orchestrator runs end-of-run synth — one `chatOnce` to fold `ask_human` Q+As into `page-types/<name>/instruction.md` and `person-data/Q&A.txt`.
8. Orchestrator prompts the terminal to close the browser when the human is done reviewing.

## What's deterministic code vs LLM

**Deterministic (not LLM):**

| Where | What |
| --- | --- |
| `src/browser/snapshot.ts` | DOM walker. Walks the accessibility tree, picks interactive elements, tags them `e1..eN`, returns structured text with `[input-type=...]`, role, name, value. Also takes a second pass for any element with `getComputedStyle(el).cursor === 'pointer'` so custom-widget controls (Workable date pickers, Greenhouse autocompletes, etc.) that are `<div onclick>` get refs too. **This is the "find fields" step the pipeline model puts at an LLM call — here it's pure JS.** |
| `src/orchestrator.ts:readPersonData` | Reads `personDataFiles` and resume path, builds the `# Person data` block. `.json` files get a `json` code fence so the LLM treats them as structured. |
| `src/mcp/server.ts:validateForInputType` | Checks HTML `type` attribute (number / email / tel / url / date / etc.) and rejects type-mismatched strings before the keystrokes happen. |
| `src/mcp/server.ts:type` (verify-after-type) | After every successful `type` call, reads the field's `.value` back. Returns the actual value in the success message — if the field is now EMPTY despite a "successful" type, returns explicit next-step guidance so the agent doesn't retry the same input. For `type="date"`, bypasses keystrokes entirely and sets value via `el.value = v + dispatchEvent('input'/'change')`. |
| `src/pages/classifier.ts:matchByPattern` | URL → page-type folder via regex. |
| `src/pages/classifier.ts` (fallback) | No-match URLs route to `unknown-form-fill` bootstrap. |
| `src/synth/end-of-run.ts` (frontmatter guardrail + atomic write) | 3-tier frontmatter cascade: when the synth produces a new instruction.md, missing fields are back-filled from (1) the on-disk version, (2) `unknown-form-fill`'s frontmatter, (3) the in-memory pageType meta. Path-typed fields (`personDataFiles`, `personDataResume`) are always force-overridden from this cascade so the synth can never invent broken paths. File write is atomic (write to `<file>.tmp` + `fs.rename`) so a Ctrl+C mid-write can't leave a half-corrupted file. |

**LLM (judgment calls per CLAUDE.md Rule 5):**

| Where | What |
| --- | --- |
| `claude -p` subprocess (the agent loop) | All form-filling decisions: which field maps to which person-data value, when to call `ask_human`, when to switch tabs, when to stop. |
| `src/synth/end-of-run.ts` | One `chatOnce` call at end of run. Classifies asked Q+As into person-facts (Q&A.txt) vs page-mechanics (instruction.md) vs job-specific (not saved). Dedupes against existing Q&A.txt. |

## Why the orchestrator is "thin"

The orchestrator does NOT:
- Read the DOM directly
- Decide which field maps to which value
- Loop over fields
- Make per-field LLM calls

The orchestrator DOES:
- Launch and own the browser process
- Spawn the agent subprocess with a carefully-built system prompt
- Host the MCP server that lets the agent drive the browser
- Prompt the human via readline when the agent calls `ask_human` or `propose_fill_plan`
- Wait for the agent to call `submit()`, then run the end-of-run synth
- Keep the browser open at the end so the human can review and click Submit

This separation is intentional. The agent's decision-making is in one place (the LLM), the browser-action primitives are in one place (the MCP tools), and the human-in-the-loop is in one place (the orchestrator's readline). Adding a new ATS means writing prose in a new `page-types/<name>/` folder — no code changes.

## The 15 MCP tools

| Tool | Gated by plan approval? | Purpose |
| --- | --- | --- |
| `snapshot` | no | Structured DOM extraction |
| `screenshot` | no | PNG of viewport |
| `click` | no | Click by ref (used for tabs, navigation, sometimes radios) |
| `click_text` | **yes** | Click by visible text (EEO, Y/N options) |
| `type` | **yes** | Type into textbox/combobox; validates HTML input-type |
| `upload` | **yes** | File upload via filechooser |
| `press_key` | no | Escape, Enter, Tab, ArrowDown, … |
| `scroll` | no | Scroll viewport |
| `wait` | no | Time or CSS-selector wait |
| `extract_text` | no | Visible text of subtree or page |
| `archive_page` | no | Markdown copy → x8note (during Overview-tab capture) |
| `ask_human` | no | Prompt terminal for input (mid-fill) |
| `propose_fill_plan` | no | Submit a structured plan for human approval |
| `navigate` | no | Follow a link |
| `submit` | no | The agent's completion signal (not a web-form submit) |

The three gated tools (`type`, `upload`, `click_text`) refuse to act until `propose_fill_plan` has returned `__APPROVED__` once. After approval, the gate is open for the rest of the URL run. See "Preview-fill" below.

## Self-improving page-types

Per CLAUDE.md's authoring model:

- **Form-fill only.** Extraction page-types were removed; the focus is job-application form filling.
- **Bootstrap.** When no page-type matches a URL, the orchestrator loads `page-types/unknown-form-fill/` (empty url-patterns, never matches in `matchByPattern`, only loaded as fallback). The agent asks the human heavily; end-of-run synth creates a real page-type folder from what it learned.
- **Knowledge accumulation.** Each run's `ask_human` answers are auto-folded into `instruction.md` (page-mechanics) and `person-data/Q&A.txt` (person-facts). The next run on the same URL shape needs fewer asks.

## Preview-fill (the approval gate)

Before any state-changing fill action (`type`, `upload`, `click_text` on radios), the agent calls `propose_fill_plan({entries: [...]})`. Each entry names:

- The field's human-readable label ("Name", "AI/ML experience", "Resume")
- The action (`type` / `upload` / `click_text` / `ask_human`)
- The value (if any) — verbatim text or filename
- The source: `person-data` / `qa-txt` / `page-action` / `ask-human-required`
- An optional one-line note

The orchestrator renders the plan to the terminal as a numbered list. **Currently auto-approved** — the user always confirmed in practice, so the readline wait was removed. The plan stays visible as an intent record; Ctrl+C is the human's escape hatch if the rendered plan looks wrong. (Re-adding the y/n prompt is a 3-line change if explicit per-run confirmation becomes desirable, e.g. behind a `--confirm` flag.)

Why this works with the agent-loop (and wouldn't with the pipeline):

- The agent has already done discovery (snapshot, tab switch, archive, re-snapshot) before planning. The plan reflects the actual page state.
- `ask_human` entries appear in the plan so the human knows what extra questions are coming.
- After approval, refs shifting mid-execution (resume upload moves everything below) is the agent's problem to handle via re-snapshot — no re-approval needed.
- Read-only and navigation tools stay un-gated, so the agent can scroll, click tabs, dismiss modals without re-asking.

This is the design's one concession to pipeline-style auditability: the human sees the entire fill BEFORE any keystroke happens, while still letting the agent loop handle dynamic-flow concerns.

## Person data: structured vs prose

`person-data/` holds two complementary files plus the resume PDF:

- **`profile.json`** — canonical source for **structured** facts. Contact info, addresses (with a location-selection rule baked in: West Coast jobs → Sunnyvale; East Coast / remote → Pittsburgh), education entries (school, degree, major, GPA, start, expected graduation, currently_enrolled), skills (programming_languages, libraries_and_tools), and experience entries (company, title, location, start, end, achievements as `-`-prefixed newline-separated strings ready to paste into textareas).
- **`Q&A.txt`** — free-text Q+A pairs for everything that doesn't fit a key-value mold: long-form essays, conditional rules ("if job is West Coast → use Sunnyvale"), EEO answers, custom application questions, learned facts the synth has accumulated from prior runs.

The orchestrator injects both into the agent's system prompt under `# Person data`, with `.json` files rendered inside ```` ```json ```` fences so the LLM treats them as structured. The agent reads the structured fields for unambiguous facts (email, phone, name, addresses) and falls back to the prose Q&A for anything else.

End-of-run synth appends new `ask_human` answers to `Q&A.txt` only. `profile.json` is human-curated; the synth never writes to it. (Future enhancement: synth could write structured fact updates to profile.json too.)

## Custom widget handling

Real job-application forms use widgets that the basic `type`/`click` primitives don't drive cleanly. Three patterns are encoded as `FRAMEWORK_PROMPT` rules so the agent handles them without per-site code:

- **Custom date pickers (Workable, Workday, Lever).** `type="text"` fields with a JS calendar overlay that pops up on focus. The agent typing into them often opens the picker and burns subsequent tool calls. Rule: when month names (Jan/Feb/.../Dec) and year arrows appear in the snapshot, stop typing and drive the picker via `click` on year arrows + `click_text` on month names. Press Escape to dismiss if needed.
- **Future-restricted date pickers.** Workable's "End date" for Experience/Education refuses to accept any date later than the current month. Symptom: → year arrow greyed, future months faded. Rule: fall back to clicking the current month/year and note the fallback in the submit summary so the human can correct before clicking Submit Application.
- **Wizard-form navigation.** Multi-step forms (Jobvite, parts of Workday) have "Next →" / "Save and Continue" buttons. These are NOT submission — they move between pages of the same form. The agent is explicitly told to click them as needed; only the FINAL "Submit Application" button on the LAST page is forbidden.

These rules live in `src/claude/prompt.ts:FRAMEWORK_PROMPT` and apply to every page-type. Each new widget pattern we discover becomes a new rule in the framework prompt — page-type instruction.md files stay focused on site-specific quirks, not widget mechanics.

## Critical files

- `src/cli.ts` — CLI entry. Parses flags, calls `orchestrate`.
- `src/orchestrator.ts` — the orchestrator. Per-URL setup + askPrompt + planPrompt + end-of-run synth + browser keep-open.
- `src/claude/runner.ts` — spawns `claude -p`, parses tool_use stream-json events, enforces tool-call + time budget (with `askInFlight` pause).
- `src/claude/prompt.ts` — `FRAMEWORK_PROMPT` (rules every page-type sees) + `buildSystemPrompt` (assembly).
- `src/mcp/server.ts` — the 15 MCP tools + plan gate (`planGate`).
- `src/mcp/session.ts` — `BrowserSession` (per-URL state: page, askedLog, planApproved, askInFlight).
- `src/browser/snapshot.ts` — DOM walker (deterministic, no LLM).
- `src/archive/index.ts` — `archiveCurrent` (agent-controlled markdown → x8note).
- `src/synth/end-of-run.ts` — end-of-run synth (one chatOnce + file writes).
- `page-types/ashby-application-fill/instruction.md` — example self-improving page-type.
- `page-types/unknown-form-fill/instruction.md` — bootstrap for new ATSes.

## Where this differs from the user's initial mental model

The user originally described jobsimple as a pipeline: "app reads DOM, app calls LLM to find fields, app calls LLM to match each field to Q&A, app calls MCP to fill them." This document is the canonical reference for why the actual design is an agent loop instead, what parts of the user's model still apply (DOM walking is code, person-data injection is code, input-type validation is code), and where the preview-fill enhancement closes the auditability gap the pipeline model would have provided.

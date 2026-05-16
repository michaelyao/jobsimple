# Project orientation

jobsimple is one unified runtime (`src/orchestrator.ts` + `src/claude/spawn.ts`): spawns `claude -p` as a subprocess driving the browser through an in-process MCP server. The agent fills the form autonomously, asks the human via `ask_human` MCP tool when unsure, and the orchestrator's end-of-run synth (`src/synth/end-of-run.ts`) folds the human's answers into `page-types/<name>/instruction.md` or `person-data/Q&A.txt`. No-page-type-match boots `page-types/unknown-form-fill/`; end-of-run synth creates a real page-type folder from the trajectory.

There is also a separate `proxy` runtime (`src/proxy/server.ts`) that exposes claude over HTTP for the dockerized admin webapp. Unrelated to scraping.

# MCP tool surface

The MCP server (`src/mcp/server.ts`) exposes 14 **general** primitives, registered once per orchestrator run: `snapshot`, `screenshot`, `click`, `click_text`, `type`, `upload`, `press_key`, `scroll`, `wait`, `extract_text`, `archive_page`, `ask_human`, `navigate`, `submit`. They are **not** per-page-type. New page-types extend `instruction.md` prose to compose existing tools, **not** the tool list. Add a new MCP tool only when a new browser primitive is genuinely needed.

# Page-type authoring model

- **Form-fill only.** Extraction page-types were removed; do not re-add speculatively.
- **Self-improving.** Page-types are not authored upfront. The agent runs against a URL → asks the human when stuck → end-of-run synth merges answers into the page-type's instruction.md and into person-data/Q&A.txt. Each run extends the durable knowledge.
- **Bootstrap.** When no page-type matches a URL, the orchestrator loads `page-types/unknown-form-fill/` (empty url-patterns, never matches in `matchByPattern`, only loaded as fallback). End-of-run synth creates a real page-type folder from what the agent learned.

---

## Rule 1 — Think Before Coding
State assumptions explicitly. Ask rather than guess.
Push back when a simpler approach exists. Stop when confused.

## Rule 2 — Simplicity First
Minimum code that solves the problem. Nothing speculative.
No abstractions for single-use code.

## Rule 3 — Surgical Changes
Touch only what you must. Don't improve adjacent code.
Match existing style. Don't refactor what isn't broken.

## Rule 4 — Goal-Driven Execution
Define success criteria. Loop until verified.
Strong success criteria let Claude loop independently.

## Rule 5 — Use the model only for judgment calls
Use for: classification, drafting, summarization, extraction, and
**semantic interpretation of context-dependent text** (e.g. form field
labels: "Email" on a job application could be the applicant's,
employer's, referral's, or emergency contact's — surface text match
cannot tell which, and would fail silently).
Do NOT use for: routing, retries, deterministic transforms on known
fixed schemas.
**Code answers only when it can answer reliably AND detectably.** If a
wrong answer would pass silently (no way for code to flag its own
mistake), the model judges instead. Text-matching against unpredictable
human-readable content is NOT deterministic — it's a judgment call
disguised as a lookup.

## Rule 6 — Token budgets are not advisory
Per-task: 4,000 tokens. Per-session: 30,000 tokens.
If approaching budget, summarize and start fresh.
Surface the breach. Do not silently overrun.

## Rule 7 — Surface conflicts, don't average them
If two patterns contradict, pick one (more recent / more tested).
Explain why. Flag the other for cleanup.

## Rule 8 — Read before you write
Before adding code, read exports, immediate callers, shared utilities.
If unsure why existing code is structured a certain way, ask.

## Rule 9 — Tests verify intent, not just behavior
Tests must encode WHY behavior matters, not just WHAT it does.
A test that can't fail when business logic changes is wrong.

## Rule 10 — Checkpoint after every significant step
Summarize what was done, what's verified, what's left.
Don't continue from a state you can't describe back.

## Rule 11 — Match the codebase's conventions, even if you disagree
Conformance > taste inside the codebase.
If you think a convention is harmful, surface it. Don't fork silently.

## Rule 12 — Fail loud
"Completed" is wrong if anything was skipped silently.
"Tests pass" is wrong if any were skipped.
Default to surfacing uncertainty, not hiding it.

---

# Runtime safety rules (apply to jobsimple's agent execution, NOT to the codebase author)

## Rule R1 — Never auto-submit web forms
The autonomous agent and the learn-mode driver must NEVER click
Submit / Submit Application / Send / Apply / Pay / Confirm / Continue
to-payment / Place Order or any equivalent button that finalises an
application, sends a message, completes a checkout, or otherwise
performs an irreversible, externally-visible state change on behalf
of the human. The human always clicks the real submit button
themselves, after reviewing the filled state. This rule overrides
any page-type `instruction.md` that tells the agent to submit; an
instruction that asks the agent to submit is treated as a mistake
and not obeyed. The agent's own internal completion call
(`mcp__jobsimple__submit`) is unrelated to web-form submission and
is always safe to call.

Enforced in: `src/claude/prompt.ts:FRAMEWORK_PROMPT` (preamble every
autonomous run sees). Page-type authors should NOT repeat this rule
in their `instruction.md` — it is implicit.

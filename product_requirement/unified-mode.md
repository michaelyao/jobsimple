# PRD — Unified mode (one runtime, self-improving page-types)

Author: Claude (paired with @camps)
Date: 2026-05-15
Status: Proposed — awaiting greenlight to implement

## Context

jobsimple currently has three runtimes:

1. **`auto` mode** — fully autonomous, runs an existing page-type, no human in the loop.
2. **`learn-shell` daemon + `learn-do` client** — interactive, human (or me-as-operator) drives every verb to author a page-type.
3. **`proxy` mode** — claude-as-a-service for the dockerized admin webapp.

The current learning workflow has two failure modes:

- **It requires me-as-operator.** The `learn-do` client expects someone outside the daemon to read `person-data/Q&A.txt`, pick refs from snapshots, and issue verbs over curl. That someone has been Claude-in-this-chat, not the human directly.
- **Authoring is upfront and high-effort.** Before producing a usable page-type, the human had to walk 50+ steps on a URL (or 100+ steps across 2+ URLs). The cost of authoring a new ATS is too high to be done frequently.

The reality the user surfaced:

- Even within the *same* page-type, every new company's `/application` has variants (label wording, field naming, new questions). Page-types are never "finished".
- Walking 3+ URLs upfront to seed a page-type is a big batch of work that the human shouldn't have to do.

**Goal**: collapse the three runtimes into one self-improving runtime. The agent tries to fill autonomously; on any unknown it asks the human; the answer is folded back into durable knowledge (instruction.md or Q&A.txt); the next run benefits. Page-types accumulate knowledge across runs. The human only types when neither the agent nor the page-type has the answer.

## Goals

1. **One command** for end users: `npm run start -- <url>`. No auto vs learn vs proxy distinction visible to the human.
2. **Agent-driven** by default; human only sees questions when the agent doesn't know what to do.
3. **Every human answer becomes durable knowledge** — auto-committed to `instruction.md` or `Q&A.txt` at end of run.
4. **First-time-on-this-ATS works** — when no page-type matches, the agent boots into a generic strategy that asks more questions, then creates a new page-type folder from what it learned.
5. **Pure-LLM field-to-value mapping** (per the user's CLAUDE.md Rule 5 update) — no aliases table, no surface text-matching for ambiguous form labels.

## Non-goals (for this PRD)

- Multi-URL batching, parallel runs, concurrency.
- A graphical UI. Terminal stdin/stdout is the interface.
- The dockerized admin webapp. It stays as-is for now; `proxy` mode keeps serving it.
- The dual page-type system (extract vs fill). Form-fill is the only kind.
- Anything ATS-specific beyond what already exists (`ashby-application-fill`).

## User experience

A first-time run against a brand-new ATS:

```
$ npm run start -- "https://boards.greenhouse.io/coolco/jobs/123/apply"
[start] launching headed browser
[start] no page-type matched. bootstrapping unknown-form-fill.
[start] agent running...

? I don't have a page-type for boards.greenhouse.io yet. What should I name it?
> greenhouse-application-fill

? I see a field named "Full Name". From person-data this is "Nathan Yao". Use it?
> yes

? I see "Why are you interested in this role?" — there's no answer in person-data.
   Type the answer (or "skip" to leave empty, or "later" to fill yourself).
> I'm drawn to CoolCo's distributed-systems work and want to learn from your infra team.

[start] field filled. continuing.

? On the EEO section, the option list is: ["American Indian", "Asian", "Black or African American", "Hispanic", "White", "Two or More Races", "Prefer not to answer"].
   From person-data your race is "Asian". I'll click "Asian". Confirm?
> yes

[start] form filled. taking screenshot. NOT clicking Submit Application (rule R1).
[start] committing learnings...
  - created page-types/greenhouse-application-fill/ (instruction.md + url-patterns.json)
  - appended 2 entries to person-data/Q&A.txt:
      - q: "Why are you interested in this role?" → a: "I'm drawn to CoolCo's distributed-systems work..."
      - q: "race (EEO)" → a: "Asian"
[start] done in 4m 12s. ready for your manual review + Submit.
```

A second-time run against the same Greenhouse (different job):

```
$ npm run start -- "https://boards.greenhouse.io/anotherco/jobs/456/apply"
[start] page-type matched: greenhouse-application-fill
[start] agent running...
[start] form filled. no human input needed.
[start] committing learnings... (none — instruction.md and Q&A.txt unchanged)
[start] done in 1m 8s. ready for your manual review + Submit.
```

When *something new* appears on URL 2 (e.g. a new long-text question the agent hasn't seen):

```
[start] agent running...
? "Describe a time you mentored a peer." — no answer in person-data.
   Type the answer (or "skip" / "later").
> [user types answer]
[start] field filled. continuing.
[start] form filled. committing learnings...
  - appended 1 entry to person-data/Q&A.txt
[start] done.
```

## Architecture

### 5 locked design decisions (recap from chat)

| # | Decision | Choice |
| - | --- | --- |
| 1 | How does the agent decide it's stuck? | Model judgment via the system prompt ("ask when you don't have a clear answer"). No code-level stuck detection. |
| 2 | Auto-commit learnings, or proposal sidecar? | Auto-commit to `page-types/` and `person-data/` at end of run. |
| 3 | No-page-type bootstrap | Built-in `unknown-form-fill` page-type with a question-heavy strategy. End-of-run synth creates a real page-type from the trajectory. |
| 4 | Legacy `learn-shell` paths | Delete. |
| 5 | Field-to-value mapping | Pure LLM, no aliases table. |

### Runtime flow

```
┌────────────────────────────────────────────────────────────────┐
│ jobsimple Node process (one per `npm run start`)                │
│                                                                  │
│  ┌─────────────┐    ┌──────────────────┐    ┌───────────────┐ │
│  │ Orchestrator│───▶│ MCP HTTP server  │◀──▶│ claude -p     │ │
│  │ (cli.ts)    │    │ (in-process)     │    │ subprocess    │ │
│  │             │    │ 14 tools:        │    │ (auto-agent)  │ │
│  │ stdin/stdout│    │   ...existing 13 │    └───────────────┘ │
│  │ readline    │◀──▶│   + ask_human    │                       │
│  │ prompt      │    │                  │                       │
│  └─────────────┘    └──────────────────┘                       │
│        │                    │                                   │
│        │            ┌───────▼────────┐                          │
│        │            │ Patchright     │                          │
│        │            │ headed browser │                          │
│        │            └────────────────┘                          │
│        │                                                         │
│        ▼ end of run                                              │
│  ┌─────────────────────────────────────┐                        │
│  │ synth (LLM via claude -p, one-shot) │                        │
│  │ → updates page-types/<name>/        │                        │
│  │ → appends person-data/Q&A.txt       │                        │
│  └─────────────────────────────────────┘                        │
└──────────────────────────────────────────────────────────────────┘
```

Per URL:
1. Orchestrator launches the headed browser, navigates to URL.
2. Matches URL against existing page-type url-patterns. If no match: load the built-in `unknown-form-fill` bootstrap page-type and set a flag `isNewPageType=true`.
3. Build system prompt = framework + matched page-type's instruction.md + injected person-data.
4. Spawn `claude -p` subprocess with MCP config.
5. Agent runs. On `ask_human` MCP call: the orchestrator's terminal prompt fires (readline), captures the human's answer, returns it to the agent. Each Q+A is recorded in the in-memory `asked` log alongside the trajectory.
6. Agent eventually calls `submit({filled: true, ...})`.
7. **End-of-run synth** (described below) reads the trajectory + asked-log + (if matched) the existing instruction.md, produces:
   - Updated instruction.md content (or fresh if bootstrap)
   - Q&A.txt additions
   - Possibly a name suggestion (if bootstrap)
   - The orchestrator auto-commits these.
8. Print summary to terminal. Exit.

### The `ask_human` MCP tool

```ts
ask_human({
  question: string,           // "What is your target hourly rate?"
  context?: string,           // "this Ashby form has a 'Compensation expectations' textbox"
  options?: string[],         // ["A) Live near hub", "B) Prefer remote", ...] — agent suggests choices when applicable
  category?: 'person_fact' | 'page_mechanic' | 'job_specific',
                              // agent's guess at what kind of knowledge this is.
                              // person_fact → eligible for Q&A.txt append.
                              // page_mechanic → eligible for instruction.md update.
                              // job_specific → not durable, don't save.
                              // synth can override at end-of-run.
}): string                    // the human's answer
```

Implementation:
- The MCP server's handler for `ask_human` calls back into a callback the orchestrator passes in (no extra transport needed — the server runs in-process with the orchestrator).
- The orchestrator uses `readline.createInterface({ input: process.stdin, output: process.stdout })` to prompt and read a line.
- The prompt format:
  ```
  ?  <question>
     <context, if provided>
     Options: A) <opt1>  B) <opt2>  (if options provided)
     [skip / later / <typed answer>]
  >
  ```
- Three special inputs:
  - `skip` — agent gets back `__SKIP__`; treats as "leave the field empty / don't fill". Not durable.
  - `later` — agent gets back `__LATER__`; treats as "stop here, human will fill in browser". Agent calls `submit({filled: false, ...})` and stops.
  - anything else — passed back verbatim.

### Asked-questions log

A new field on `OrchestratorOptions`/run record:

```ts
interface AskedQA {
  question: string;
  context?: string;
  category?: 'person_fact' | 'page_mechanic' | 'job_specific';
  answer: string;             // verbatim human input, before special-input handling
  resolution: 'answered' | 'skipped' | 'later';
}
```

Stored in `runs/<stamp>/<slug>/asked.jsonl` and held in memory for the post-run synth.

### End-of-run synthesizer

A new prompt branch in `src/learn/synth.ts` (or a sibling file):

Inputs:
- Trajectory (verbs the agent took)
- Asked log (Q&A pairs)
- Existing instruction.md (if a page-type matched at start)
- Existing Q&A.txt (to dedupe)
- Whether this was bootstrap (no match)

Outputs (returned as JSON, then code writes the files):
```json
{
  "page_type_name": "greenhouse-application-fill",
  "instruction_md": "<full updated content>",
  "url_patterns": ["..."],
  "qa_appends": [
    { "key": "Why are you interested in this role?", "value": "...", "scope": "person_fact" }
  ],
  "summary": "Created new page-type for Greenhouse. Learned 2 new person-facts."
}
```

The synth prompt explicitly classifies each asked-Q+A into person-fact / page-mechanic / job-specific (defaulting to the agent's `category` but able to override). Only person-facts and page-mechanics produce durable updates.

**Dedup against Q&A.txt**: the synth gets the current Q&A.txt content and is instructed to NOT append entries that are semantically equivalent to existing ones. (LLM judgment — Rule 5 again, since "equivalent" is fuzzy.)

### Bootstrap: `page-types/unknown-form-fill/`

A minimal page-type the orchestrator loads when no URL pattern matches. Its instruction.md says:

- "You're on an unfamiliar form. Your job is to fill it from person-data and ask the human whenever you're unsure."
- "Start by calling snapshot. Use `ask_human` early to confirm what kind of page this is (job application? signup? something else?) — this helps name the page-type after the run."
- "Click any obvious tabs (Overview / Description) and call archive_page if it looks like a job description."
- "Fill text fields, Y/N pairs, and EEO sections as you would on Ashby. Ask the human whenever a field name doesn't clearly map to person-data."
- "End with `submit({filled: true})`. Never click Submit Application."

url-patterns.json: `["^https?://"]` (matches everything — but is loaded by special-case fallback, NOT by `matchByPattern` precedence — see Files section).

### Auto-commit policy

- Bootstrap session creates `page-types/<synth-suggested-name>/instruction.md` + `url-patterns.json` if no folder of that name exists. If a folder by that name DOES exist (collision), the orchestrator suffixes `-2`, `-3`, etc.
- Page-type-matched session OVERWRITES `page-types/<matched-name>/instruction.md` with the synth output, backing up the old to `.instruction.md.bak-<stamp>`.
- Q&A.txt: append new entries with a `# learned <timestamp>` divider so they're easy to spot.
- All commits happen inside a single try/catch — failures log to stderr but don't crash the run (the agent's work is already done).

## Files

### New

- `src/orchestrator/ask-human.ts` (~50 lines) — readline-based terminal prompt. Exports `createAskHumanHandler(): (req) => Promise<string>`.
- `src/mcp/server.ts` — add `ask_human` MCP tool. Takes the handler from the orchestrator via the existing `BrowserSession` (or a new context object).
- `src/learn/end-of-run-synth.ts` (~120 lines) — synth prompt + JSON parse + file writes. Reuses `chatOnce` from `src/proxy/chat.ts`.
- `page-types/unknown-form-fill/instruction.md` + `url-patterns.json` — bootstrap page-type.

### Modified

- `src/orchestrator.ts` — wire the ask-human handler into the MCP session; collect the asked log; call end-of-run synth before the next URL.
- `src/pages/classifier.ts` — when no page-type matches, route to `unknown-form-fill` automatically (bypassing the LLM classifier dialog).
- `src/claude/prompt.ts:FRAMEWORK_PROMPT` — list `ask_human` in tool table; add a rule "When you don't have a clear answer from person-data or this page-type's instruction.md, call `ask_human` rather than guessing or inventing."
- `README.md` — replace "Three runtimes" with "One mode (unified, self-improving)". Remove learn-shell workflow section.
- `CLAUDE.md` — update "Project orientation": only one runtime (unified) + proxy for the admin webapp.
- `package.json` — remove `learn-shell`, `learn-do`, `synth-from-trajectory` scripts.

### Deleted

- `src/learn/shell.ts`
- `src/learn/do.ts`
- `src/learn/shell-types.ts`
- `src/learn/synth-from-trajectory.ts`
- `src/learn/synth.ts` (moves logic into `end-of-run-synth.ts`; the old synth is extract-mode-oriented and not reusable in the new flow)
- `src/learn/session.ts`, `src/learn/step.ts`, `src/learn/inspect.ts`, `src/learn/archive-cli.ts` (legacy one-off commands; not referenced from the new flow)

### Reused (no changes)

- `src/claude/spawn.ts`, `src/claude/runner.ts`, `src/claude/protocol.ts` — agent subprocess plumbing.
- `src/mcp/session.ts` — browser session abstraction.
- `src/browser/launch.ts`, `src/browser/snapshot.ts` — browser + snapshot.
- `src/archive/*` — archive_page implementation.
- `src/proxy/chat.ts` — for the end-of-run synth's claude one-shot call.
- `src/pages/loader.ts` — page-type loading.
- `src/output/writer.ts` — JSONL output writer.

## Verification

After implementation, run these three scenarios in order:

1. **Known page-type, fully covered by knowledge** — run against the Lambda Ashby URL:
   ```
   npm run start -- "https://jobs.ashbyhq.com/lambda/0663f04c-097d-414f-b0a0-414a7cf153d6/application?utm_source=Simplify"
   ```
   Expected: no `ask_human` calls (or 1–2 at most for genuinely new variants). Form filled. Q&A.txt unchanged. instruction.md unchanged or trivially updated. Submit not clicked.

2. **Bootstrap a brand-new ATS** — pick a Greenhouse or Workday URL:
   ```
   npm run start -- "<greenhouse-or-workday-url>"
   ```
   Expected: `[start] no page-type matched. bootstrapping unknown-form-fill.` The agent asks the human for: a page-type name, several field-to-person-data mappings, EEO answers. At end of run: a new `page-types/greenhouse-application-fill/` (or workday-) folder is created with reasonable instruction.md content. Q&A.txt appended with the new facts. Submit not clicked.

3. **Second run against same new ATS** — different job on the same site:
   ```
   npm run start -- "<another-greenhouse-url>"
   ```
   Expected: page-type matches now. Far fewer `ask_human` calls — only on variants not seen in run 2. Q&A.txt facts from run 2 are reused without re-asking.

A pass on all three demonstrates the self-improvement loop works.

## Open questions / risks

1. **`ask_human` UX while a headed browser is open** — the human's attention is split between the browser (watching the agent act) and the terminal (answering questions). Acceptable for v1; consider a system notification (`osascript` on macOS) if the gap is jarring.

2. **Auto-commit blast radius** — if the synth produces a bad instruction.md, the next run uses it and may snowball. Mitigation: backup file (`.instruction.md.bak-<stamp>`) is always written. A bad commit can be rolled back manually. Worth adding a `npm run revert` script later.

3. **Q&A.txt growth** — over many runs Q&A.txt could grow large enough to hurt context. Mitigation: the synth's "dedupe against existing" step. Long-term: structured Q&A with topic tags so the orchestrator can inject only relevant slices per page-type.

4. **Bootstrap ambiguity** — what if the human's first answer to "what should I name this page-type?" is unhelpful ("idk")? The synth should fall back to a host-derived name (`<host-shortname>-application-fill`). Code-level fallback.

5. **The `learn-shell` deletion is destructive** — it works, just isn't the right UX. Anyone using it on another branch loses it. Mitigation: this is solo-dev; no other consumers.

6. **`claude -p` reliability for `ask_human`** — the agent must follow the "ask, don't guess" rule. The FRAMEWORK_PROMPT change is the only enforcement. If the agent ignores it and invents values, the form gets filled wrong and the human catches it on review (rule R1 means the human always reviews before submit). Acceptable.

7. **Concurrent runs** — out of scope. If the user runs two `npm run start`s simultaneously, both might write to the same page-type folder. Document "one run at a time".

## Out of scope (deferred)

- Structured person-data (YAML with semantic keys). Adding this later doesn't break the pure-LLM mapping rule — it would just make injected context cleaner.
- `npm run revert` to roll back a bad commit.
- Multi-language form support.
- Anti-bot escalation (CapSolver, residential proxy, etc.). Stealth recipe stays as-is.
- Migration of existing `learn-shell` trajectories at `runs/learn/`. They become orphans; the user can delete the folder.

## Sequencing (implementation order, if greenlit)

1. Add `ask_human` MCP tool (+ FRAMEWORK_PROMPT update).
2. Wire readline handler in orchestrator + asked-log capture.
3. Create `page-types/unknown-form-fill/`.
4. Update classifier to route no-match → unknown-form-fill.
5. Write end-of-run synth (prompt + JSON parse + file writes).
6. Delete legacy learn-* files + npm scripts.
7. Update README + CLAUDE.md.
8. Typecheck.
9. Run verification scenario 1 (known page-type) — quickest signal.
10. Run scenarios 2 + 3 (bootstrap + second-run) with real URLs the user provides.

Estimated total: ~250 lines added, ~600 lines deleted. Should be doable in one pass.

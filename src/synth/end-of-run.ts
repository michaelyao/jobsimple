// End-of-run synthesizer for the unified jobsimple runtime.
//
// After the agent calls submit(), this module folds any questions the agent
// asked the human back into durable knowledge:
//   - person facts → appended to person-data/Q&A.txt
//   - page mechanics → folded into page-types/<name>/instruction.md
//   - new page-type (bootstrap runs) → creates page-types/<name>/
//
// "Pure-LLM" everywhere: the synth uses claude (via chatOnce) for the
// classification AND the prose writes. No code-level alias matching.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import matter from 'gray-matter';
import { chatOnce, extractJsonBlock } from '../proxy/chat.ts';
import type { AskedQA } from '../mcp/session.ts';
import type { PageType } from '../pages/types.ts';

export interface EndOfRunSynthInput {
  url: string;
  sessionUrl: string;          // final URL the agent ended on (may differ if it navigated)
  pageType: PageType;          // the matched page-type OR the unknown-form-fill bootstrap
  isBootstrap: boolean;        // true when pageType is unknown-form-fill
  askedLog: AskedQA[];
  pageTypesDir: string;
  personDataDir: string;
  runDir: string;
}

export interface EndOfRunSynthResult {
  pageTypeCreated?: string;
  pageTypeUpdated?: string;
  qaAppended: number;
  summary?: string;
}

const SYNTH_SYSTEM = `You are the end-of-run synthesizer for jobsimple, a self-improving job-application form-filler.

Inputs you receive:
- The URL the run targeted, and what kind of page-type was active (either a real one OR the bootstrap "unknown-form-fill").
- The full asked-questions log: each entry is {question, context, options?, category?, answer, resolution}. resolution is "answered" / "skipped" / "later".
- If a real page-type was active: its current instruction.md content.
- The current person-data/Q&A.txt content (so you can avoid duplicate entries).

Your job:
1. For each asked entry with resolution="answered", classify whether the human's answer is a:
   - person_fact: a durable fact about the human that would apply to other job applications (e.g. "I prefer hybrid work near Bay Area", "target compensation is $35/hour", "race=Asian", "I am a US citizen"). Output as a Q&A.txt append (verbatim Q, verbatim A).
   - page_mechanic: a fact about how this ATS/page works (e.g. "Workday's 'Position' field expects the job title", "Greenhouse splits Name into First/Last", "this site's EEO uses dropdown widgets"). Output as a strategy step or rule to fold into the instruction.md.
   - job_specific: a one-off override that should NOT be saved (e.g. "for this specific job, mention my BART internship"). Skip.
   - Skipped/later entries: ignore — no durable learning.
2. **Dedupe Q&A appends against the existing Q&A.txt.** If a semantically equivalent entry exists (the question is already answered), do NOT append it again. Use judgment — exact wording may differ.
3. If \`isBootstrap\` was true: produce a fresh instruction.md modeled on the existing \`ashby-application-fill\` shape (Goal / Strategy / Completion signal / Person data / Rules), tailored to what the asked-log + URL host suggest about this ATS. Also produce url-patterns (1-2 regex strings, tight to the form path, permissive on company/job-id). Suggest a kebab-case page-type name; prefer the human's suggestion if one of the asked entries was about naming.
4. If \`isBootstrap\` was false: produce an updated instruction.md that preserves what already worked and adds new page_mechanic learnings as new strategy steps or rule entries. Do not regress.

Reply with ONLY this JSON object — no prose outside, no markdown fences:

{
  "page_type_name": "<kebab-case, e.g. greenhouse-application-fill>",
  "instruction_md": "<full markdown, including frontmatter>",  // omit if no instruction.md update is needed
  "url_patterns": ["<regex>", "..."],                          // required only when creating a new page-type
  "qa_appends": [
    { "question": "<verbatim or normalized>", "answer": "<verbatim>" }
  ],
  "summary": "<one-line human-readable summary of what changed>"
}

Constraints:
- instruction.md frontmatter must include defaultGoal, maxToolCalls, maxSeconds, archive (false for fill page-types), personDataFiles, personDataResume.
- **DO NOT modify \`personDataFiles\` or \`personDataResume\` values when updating an existing instruction.md** — these are runtime configuration paths the orchestrator resolves relative to person-data/. They are NOT learnings. If you must include them in the output, copy the existing values byte-for-byte. Inventing generic-looking paths like \`person-data/resume.pdf\` or \`person-data/Q&A.txt\` will break the next run.
- NEVER include any rule telling the agent to click Submit Application — framework rule R1 forbids it.
- Keep the instruction.md focused; don't pile in speculative cases.
- Output an empty qa_appends array if nothing durable was learned. Omit instruction_md / url_patterns if the run produced no page-mechanic learnings.`;

interface SynthRawOutput {
  page_type_name?: string;
  instruction_md?: string;
  url_patterns?: string[];
  qa_appends?: Array<{ question: string; answer: string }>;
  summary?: string;
}

export async function runEndOfRunSynth(
  input: EndOfRunSynthInput,
): Promise<EndOfRunSynthResult | null> {
  // Nothing to learn? Skip the LLM round-trip.
  const durable = input.askedLog.filter((a) => a.resolution === 'answered');
  if (durable.length === 0 && !input.isBootstrap) return { qaAppended: 0 };

  // Read existing Q&A.txt and instruction.md for dedup / merge context.
  const qaPath = path.join(input.personDataDir, 'Q&A.txt');
  const existingQA = await fs.readFile(qaPath, 'utf8').catch(() => '');
  const existingInstruction = input.isBootstrap ? '' : input.pageType.instruction;

  // Build the user payload for claude.
  const userMsg = [
    `## URL\n${input.url}`,
    `## Page-type at start of run\n${
      input.isBootstrap
        ? '(bootstrap — no real page-type matched; agent used unknown-form-fill)'
        : input.pageType.name
    }`,
    `## isBootstrap\n${input.isBootstrap}`,
    `## URL host\n${new URL(input.url).host}`,
    `## Existing instruction.md (if not bootstrap)\n\`\`\`\n${existingInstruction || '(none)'}\n\`\`\``,
    `## Current Q&A.txt\n\`\`\`\n${existingQA || '(empty)'}\n\`\`\``,
    `## Asked-questions log (${input.askedLog.length} entries)\n\`\`\`json\n${JSON.stringify(input.askedLog, null, 2)}\n\`\`\``,
  ].join('\n\n');

  const r = await chatOnce({
    system: SYNTH_SYSTEM,
    messages: [{ role: 'user', content: userMsg }],
  });
  const parsed = extractJsonBlock(r.content) as SynthRawOutput | null;
  if (!parsed) {
    // Save the raw output for debugging; don't crash the run.
    await fs.writeFile(
      path.join(input.runDir, 'synth-raw.txt'),
      `--- synth raw output (no valid JSON found) ---\n${r.content}\n`,
    );
    throw new Error(`synth returned no valid JSON. raw saved to ${path.join(input.runDir, 'synth-raw.txt')}`);
  }

  const result: EndOfRunSynthResult = { qaAppended: 0 };

  // 1. Write the page-type folder (create new, or update existing).
  if (parsed.instruction_md) {
    const targetName = input.isBootstrap
      ? (parsed.page_type_name ?? `unknown-${new URL(input.url).host.split('.')[0]}-fill`)
      : input.pageType.name;

    // DETERMINISTIC FRONTMATTER GUARDRAIL.
    //
    // Risk seen in the wild: the synth has emitted instruction.md output
    // that either invents bogus paths (`person-data/resume.pdf`) or drops
    // the frontmatter entirely. To avoid breaking the next run silently,
    // we force the path-typed fields and back-fill any frontmatter the
    // synth dropped from:
    //   1. the existing instruction.md (when updating)
    //   2. unknown-form-fill (the canonical bootstrap, always trustworthy)
    //   3. the loaded pageType meta (in-memory)
    // ...in that order of preference for each field.
    //
    // We also write atomically (temp file + rename) so Ctrl+C between
    // open() and close() can't leave a half-written file.

    // Build a cascade of meta sources to fall back through.
    const sources: Array<Record<string, unknown>> = [];
    if (!input.isBootstrap) {
      // The current on-disk page-type's frontmatter (re-read fresh from disk
      // in case the orchestrator's in-memory copy is stale or empty).
      const existingPath = path.join(input.pageTypesDir, input.pageType.name, 'instruction.md');
      try {
        const existingRaw = await fs.readFile(existingPath, 'utf8');
        sources.push(matter(existingRaw).data);
      } catch {
        /* missing — fine */
      }
    }
    // The canonical bootstrap defaults — always trustworthy if the user
    // hasn't broken unknown-form-fill itself.
    try {
      const bootstrapRaw = await fs.readFile(
        path.join(input.pageTypesDir, 'unknown-form-fill', 'instruction.md'),
        'utf8',
      );
      sources.push(matter(bootstrapRaw).data);
    } catch {
      /* missing — fine */
    }
    // The orchestrator's in-memory meta for the current page-type.
    sources.push(input.pageType.meta as unknown as Record<string, unknown>);

    const pickFrom = (key: string): unknown => {
      for (const src of sources) {
        if (src && src[key] != null) return src[key];
      }
      return undefined;
    };

    const fm = matter(parsed.instruction_md);
    // Force path-typed fields. These are not learnings; they're runtime
    // configuration the synth must never invent or omit.
    const personDataFiles = pickFrom('personDataFiles');
    const personDataResume = pickFrom('personDataResume');
    if (personDataFiles) fm.data.personDataFiles = personDataFiles;
    if (personDataResume) fm.data.personDataResume = personDataResume;
    // Back-fill any non-path frontmatter the synth dropped (defaultGoal,
    // maxToolCalls, maxSeconds, archive). If the synth set them, keep its
    // values; only fall back when missing.
    for (const key of ['defaultGoal', 'maxToolCalls', 'maxSeconds', 'archive']) {
      if (fm.data[key] == null) {
        const v = pickFrom(key);
        if (v != null) fm.data[key] = v;
      }
    }
    parsed.instruction_md = matter.stringify(fm.content, fm.data);

    const folder = path.join(input.pageTypesDir, targetName);
    const instructionPath = path.join(folder, 'instruction.md');
    const patternsPath = path.join(folder, 'url-patterns.json');

    await fs.mkdir(folder, { recursive: true });

    // Back up existing instruction.md (only when updating).
    if (!input.isBootstrap) {
      try {
        const existing = await fs.readFile(instructionPath, 'utf8');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await fs.writeFile(path.join(folder, `.instruction.md.bak-${stamp}`), existing);
      } catch {
        /* no existing file */
      }
    }
    // Atomic write: temp file in the same dir, then rename. Rename is
    // atomic on POSIX, so an interrupted process leaves either the old
    // or the new file intact — never a half-written one.
    const tmpPath = `${instructionPath}.tmp-${process.pid}`;
    await fs.writeFile(tmpPath, parsed.instruction_md);
    await fs.rename(tmpPath, instructionPath);

    // url-patterns: only write when bootstrap (creating) — don't clobber on update
    // unless the synth explicitly produced new patterns.
    if (input.isBootstrap) {
      const patterns =
        parsed.url_patterns && parsed.url_patterns.length > 0
          ? parsed.url_patterns
          : [`^${escapeRegex(new URL(input.url).origin)}`];
      await fs.writeFile(patternsPath, JSON.stringify(patterns, null, 2) + '\n');
      result.pageTypeCreated = targetName;
    } else {
      result.pageTypeUpdated = targetName;
    }
  }

  // 2. Append Q&A entries (if any).
  if (parsed.qa_appends && parsed.qa_appends.length > 0) {
    const stamp = new Date().toISOString().slice(0, 10);
    const lines = [
      ``,
      `# learned ${stamp} from ${new URL(input.url).host}`,
      ...parsed.qa_appends.flatMap((qa) => [`Q: ${qa.question}`, `A: ${qa.answer}`, ``]),
    ];
    await fs.appendFile(qaPath, lines.join('\n'));
    result.qaAppended = parsed.qa_appends.length;
  }

  result.summary = parsed.summary;
  return result;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

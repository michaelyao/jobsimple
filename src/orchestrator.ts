import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { stderr, stdin, stdout } from 'node:process';
import * as readline from 'node:readline/promises';
import { type AskHumanRequest, BrowserSession, type FillPlanEntry } from './mcp/session.ts';
import { runEndOfRunSynth } from './synth/end-of-run.ts';
import { writeApplicationSummary } from './output/application-summary.ts';
import { launchBrowser, type BrowserHandle } from './browser/launch.ts';
import { takeSnapshot } from './browser/snapshot.ts';
import { startMcpEndpoint } from './mcp/server.ts';
import { runOneUrl } from './claude/runner.ts';
import { buildSystemPrompt, buildUserMessage } from './claude/prompt.ts';
import { loadAllPageTypes } from './pages/loader.ts';
import { matchByPattern } from './pages/classifier.ts';
import type { PageType } from './pages/types.ts';
import { JsonlWriter, type ResultRecord, type ArchiveRecord } from './output/writer.ts';
import { archivePage } from './archive/index.ts';

export interface OrchestratorOptions {
  urls: string[];
  goal?: string;
  out: string | null;
  pageTypesDir: string;
  runsRoot: string;
  profilesRoot: string;
  autoClassify: boolean;
  skipUnmatched: boolean;
  matchOnly: string[] | null;
  headless: boolean;
  noGap: boolean;
  classifierModel?: string;
  archiveOverride?: 'on' | 'off';
  archiveNotebook?: string;
  personDataDir?: string;
}

async function readPersonData(
  dir: string,
  files: string[] | undefined,
  resume: string | undefined,
): Promise<{ files: { name: string; content: string }[]; resumePath?: string }> {
  const out: { name: string; content: string }[] = [];
  for (const f of files ?? []) {
    const abs = path.join(dir, f);
    try {
      const content = await fs.readFile(abs, 'utf8');
      out.push({ name: f, content });
    } catch (e) {
      stderr.write(`  [person-data] missing ${abs}: ${(e as Error).message}\n`);
    }
  }
  let resumePath: string | undefined;
  if (resume) {
    const abs = path.join(dir, resume);
    try {
      await fs.access(abs);
      resumePath = abs;
    } catch {
      stderr.write(`  [person-data] resume file not found: ${abs}\n`);
    }
  }
  return { files: out, resumePath };
}

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function slugifyForDir(url: string): string {
  try {
    const u = new URL(url);
    const slug = (u.host + u.pathname).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    return slug.slice(0, 80) || 'page';
  } catch {
    return 'page';
  }
}

async function navigateAndFingerprint(browser: BrowserHandle, url: string) {
  const resp = await browser.page.goto(url, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await browser.page.waitForTimeout(5_000);
  const snap = await takeSnapshot(browser.page);
  return {
    url: snap.url,
    title: snap.title,
    textPreview: snap.textPreview,
    httpStatus: resp?.status() ?? null,
  };
}

export async function orchestrate(opts: OrchestratorOptions): Promise<void> {
  const stamp = nowStamp();
  const writer = await JsonlWriter.create(opts.out);
  let pageTypes = await loadAllPageTypes(opts.pageTypesDir);
  if (opts.matchOnly && opts.matchOnly.length > 0) {
    pageTypes = pageTypes.filter((t) => opts.matchOnly!.includes(t.name));
    if (pageTypes.length === 0) {
      throw new Error(`--match-only filtered out every page type`);
    }
  }
  stderr.write(
    `[jobsimple] loaded ${pageTypes.length} page-types: ${pageTypes.map((t) => t.name).join(', ')}\n`,
  );

  const browser = await launchBrowser({
    profileRoot: opts.profilesRoot,
    profileName: 'main',
    headless: opts.headless,
  });

  try {
    for (let i = 0; i < opts.urls.length; i++) {
      const url = opts.urls[i];
      const slug = slugifyForDir(url);
      const runDir = path.join(opts.runsRoot, stamp, `${String(i + 1).padStart(2, '0')}-${slug}`);

      stderr.write(`\n[jobsimple] ${i + 1}/${opts.urls.length} → ${url}\n`);

      const record: ResultRecord = {
        url,
        pageType: null,
        goal: '',
        status: 'skipped',
        data: null,
        toolCalls: 0,
        modelMessages: 0,
        elapsedMs: 0,
        errors: [],
        runDir,
      };

      const startedAt = Date.now();
      try {
        const fingerprint = await navigateAndFingerprint(browser, url);
        stderr.write(`  status=${fingerprint.httpStatus} title="${fingerprint.title.slice(0, 80)}"\n`);

        // matchByPattern only considers page-types with non-empty url-patterns,
        // so the bootstrap `unknown-form-fill` (empty patterns) never matches here.
        let pageType: PageType | null = matchByPattern(url, pageTypes);
        let isBootstrap = false;
        if (!pageType) {
          const bootstrap = pageTypes.find((t) => t.name === 'unknown-form-fill');
          if (!bootstrap) {
            stderr.write(`  no pattern match AND no unknown-form-fill bootstrap — skipping\n`);
            record.status = 'skipped';
            record.errors.push('no matching page-type and no unknown-form-fill bootstrap installed');
            record.elapsedMs = Date.now() - startedAt;
            await writer.write(record);
            continue;
          }
          pageType = bootstrap;
          isBootstrap = true;
          stderr.write(`  no pattern match — bootstrapping with unknown-form-fill (will create new page-type at end of run)\n`);
        }

        record.pageType = pageType.name;
        const goal = opts.goal ?? pageType.meta.defaultGoal ?? 'Follow the page-type instructions.';
        record.goal = goal;
        stderr.write(`  page-type=${pageType.name} goal="${goal.slice(0, 80)}"\n`);

        const askPrompt = async (req: AskHumanRequest): Promise<string> => {
          // Render the question to stderr (so it doesn't pollute --out stdout),
          // then read one line from stdin via readline.
          const lines: string[] = [];
          lines.push('');
          lines.push(`? ${req.question}`);
          if (req.context) lines.push(`  context: ${req.context}`);
          if (req.options && req.options.length > 0) {
            lines.push(`  options: ${req.options.join('  ')}`);
          }
          lines.push(`  [type answer / "skip" leaves field empty / "later" stops so you can finish in the browser]`);
          stderr.write(lines.join('\n') + '\n');
          const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
          try {
            const ans = await rl.question('> ');
            return ans;
          } finally {
            rl.close();
          }
        };
        const planPrompt = async (entries: FillPlanEntry[]): Promise<'approved' | 'rejected'> => {
          // Render the agent's proposed fill plan to stderr in a readable
          // numbered list, then auto-approve. The plan stays visible in the
          // terminal as an intent record; if anything looks wrong, the human
          // can Ctrl+C before the agent finishes. Blocking on y/n was
          // removed at user request — they always pressed y.
          const lines: string[] = [];
          lines.push('');
          lines.push(`[jobsimple] Agent's fill plan (${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}) — auto-approved:`);
          lines.push('');
          for (let idx = 0; idx < entries.length; idx++) {
            const e = entries[idx]!;
            const num = `${idx + 1}.`.padEnd(4);
            const refTag = e.ref ? ` → ${e.ref}` : '';
            const valTag = e.value !== undefined ? ` "${e.value.length > 80 ? e.value.slice(0, 77) + '…' : e.value}"` : '';
            lines.push(`  ${num}${e.action}${valTag}${refTag}    (${e.field})`);
            lines.push(`        source: ${e.source}${e.note ? ` — ${e.note}` : ''}`);
          }
          lines.push('');
          lines.push('  (Ctrl+C now if any of the above looks wrong; otherwise the agent will execute.)');
          lines.push('');
          stderr.write(lines.join('\n') + '\n');
          return 'approved';
        };
        const session = new BrowserSession(browser.page, { askPrompt, planPrompt });
        const endpoint = await startMcpEndpoint(session);

        try {
          const personDataDir = opts.personDataDir ?? path.join(process.cwd(), 'person-data');
          const pd = await readPersonData(
            personDataDir,
            pageType.meta.personDataFiles,
            pageType.meta.personDataResume,
          );
          const systemPrompt = buildSystemPrompt({
            pageTypeInstruction: pageType.instruction,
            examples: pageType.examples,
            personData: pd.files,
            resumePath: pd.resumePath,
          });
          const userMessage = buildUserMessage({ url, goal });

          const result = await runOneUrl({
            url,
            systemPrompt,
            userMessage,
            mcpEndpoint: { url: endpoint.url, token: endpoint.token },
            runDir,
            budget: {
              maxToolCalls: pageType.meta.maxToolCalls ?? 30,
              maxSeconds: pageType.meta.maxSeconds ?? 120,
            },
            model: pageType.meta.model,
            session,
          });

          record.status = result.status;
          record.data = result.submittedData;
          record.toolCalls = result.toolCalls;
          record.modelMessages = result.modelMessages;
          record.elapsedMs = result.elapsedMs;
          if (result.status !== 'ok' && result.stderr) {
            record.errors.push(result.stderr.slice(-500));
          }
          stderr.write(
            `  result status=${result.status} toolCalls=${result.toolCalls} elapsedMs=${result.elapsedMs}\n`,
          );
        } finally {
          await endpoint.close();
        }

        // Archive the page (independent of agent submit success).
        try {
          const ar = await archivePage({
            page: browser.page,
            pageType,
            extractedData: record.data,
            goal,
            cliOverride: opts.archiveOverride,
            cliNotebook: opts.archiveNotebook,
            runDir,
          });
          if (ar) {
            const rec: ArchiveRecord = { endpoint: ar.endpoint };
            if (ar.ok) {
              rec.noteId = ar.noteId;
              rec.noteUrl = ar.noteUrl;
              rec.duplicate = ar.duplicate;
              if (ar.imagesUploaded !== undefined) rec.imagesUploaded = ar.imagesUploaded;
            } else {
              rec.error = ar.error;
            }
            if (record.status !== 'ok') rec.archivedDespite = record.status;
            record.archive = rec;
            if (ar.ok) {
              stderr.write(
                `  archive ok via ${ar.endpoint}${ar.duplicate ? ' (duplicate)' : ''} → ${ar.noteUrl}\n`,
              );
            } else {
              stderr.write(`  archive FAILED via ${ar.endpoint}: ${ar.error.slice(0, 200)}\n`);
            }
          }
        } catch (e) {
          record.archive = {
            endpoint: 'save-article',
            error: `archive crashed: ${(e as Error).message}`,
          };
          stderr.write(`  archive crashed: ${(e as Error).message}\n`);
        }

        // End-of-run synth: fold what the agent learned (asked-questions log)
        // back into page-types/<name>/instruction.md and person-data/Q&A.txt.
        // Bootstrap runs create a NEW page-type folder. Always best-effort —
        // failures here log to stderr and don't crash the run.
        try {
          const synthResult = await runEndOfRunSynth({
            url,
            sessionUrl: browser.page.url(),
            pageType,
            isBootstrap,
            askedLog: session.askedLog,
            pageTypesDir: opts.pageTypesDir,
            personDataDir: opts.personDataDir ?? path.join(process.cwd(), 'person-data'),
            runDir,
          });
          if (synthResult) {
            const parts: string[] = [];
            if (synthResult.pageTypeCreated) parts.push(`created page-types/${synthResult.pageTypeCreated}/`);
            if (synthResult.pageTypeUpdated) parts.push(`updated page-types/${synthResult.pageTypeUpdated}/instruction.md`);
            if (synthResult.qaAppended > 0) parts.push(`appended ${synthResult.qaAppended} entrie(s) to Q&A.txt`);
            stderr.write(`  synth: ${parts.length > 0 ? parts.join(', ') : 'no durable learnings'}\n`);
            if (synthResult.summary) stderr.write(`         ${synthResult.summary}\n`);
          }
        } catch (e) {
          stderr.write(`  synth crashed (run is otherwise complete): ${(e as Error).message}\n`);
        }

        // Application summary: render the agent's fill plan + asked Q+As to
        // the terminal AND save as a markdown file named by job metadata.
        // Always runs, even on budget_exceeded / timeout — the partial summary
        // is useful for the human to manually finish the form.
        try {
          await writeApplicationSummary({
            url,
            pageTypeName: pageType.name,
            runStatus: record.status,
            runDir,
            jobMetadata: session.jobMetadata,
            askedLog: session.askedLog,
            proposedPlan: session.proposedPlan,
            projectRoot: process.cwd(),
          });
        } catch (e) {
          stderr.write(`  application summary failed (run is otherwise complete): ${(e as Error).message}\n`);
        }
      } catch (e) {
        record.status = 'crashed';
        record.errors.push((e as Error).message);
        record.elapsedMs = Date.now() - startedAt;
        stderr.write(`  ERROR ${(e as Error).message}\n`);
      }

      await writer.write(record);

      if (i < opts.urls.length - 1 && !opts.noGap) {
        const wait = 30_000 + Math.random() * 30_000;
        stderr.write(`  sleep ${(wait / 1000).toFixed(0)}s\n`);
        await browser.page.waitForTimeout(wait);
      }
    }
    // Keep the browser open after the last URL so the human can review the
    // filled form and click Submit themselves. Wait for an explicit Enter
    // before closing.
    stderr.write(
      '\n[jobsimple] runs complete — browser left open for review.\n' +
        '  Finish anything the agent left undone, click Submit yourself, then press Enter here to close.\n' +
        '  (Ctrl+C also exits, but may leave a stray process — Enter is cleaner.)\n',
    );
    const rl = readline.createInterface({ input: stdin, output: stdout });
    try {
      await rl.question('> ');
    } finally {
      rl.close();
      // readline with terminal:true puts stdin in raw mode and keeps it
      // ref'd. Without unref(), the event loop stays alive after this
      // function returns and the process hangs. cli.ts also does
      // process.exit(0) as belt-and-suspenders.
      stdin.unref();
    }
  } finally {
    await browser.close();
  }
}

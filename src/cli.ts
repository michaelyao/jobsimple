#!/usr/bin/env node
import 'dotenv/config';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { orchestrate } from './orchestrator.ts';

const __filename = fileURLToPath(import.meta.url);
const SRC_DIR = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(SRC_DIR, '..');

async function loadUrlsFromFile(file: string): Promise<string[]> {
  const txt = await fs.readFile(file, 'utf8');
  return txt
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('#'));
}

async function main() {
  const program = new Command()
    .name('jobsimple')
    .description('Agent-driven webpage automation CLI')
    .argument('[url]', 'A single URL to process')
    .option('--urls <urls>', 'Comma-separated list of URLs')
    .option('--file <path>', 'File with one URL per line (# for comments)')
    .option('--goal <text>', 'Override the per-page-type default goal for this run')
    .option('--out <path>', 'Write JSONL to this file (default: stdout)')
    .option('--auto-classify', 'Accept LLM classifier output without prompting', false)
    .option('--skip-unmatched', 'Skip unmatched URLs without classifying', false)
    .option('--match-only <names>', 'Only consider these page types (comma-separated)')
    .option('--headless', 'Run browser headless (default: headed)', false)
    .option('--no-gap', 'Disable the 30-60s human-feel gap between URLs (dev only)')
    .option('--classifier-model <model>', 'Model alias for the classifier call (default: cheaper model)')
    .option('--archive', 'Force archiving on, overriding page-type setting')
    .option('--no-archive', 'Force archiving off, overriding page-type setting')
    .option('--archive-notebook <name>', 'Override archive notebook (requires X8NOTE_API_KEY env var)')
    .option('--page-types-dir <path>', 'Override page-types directory', path.join(PROJECT_ROOT, 'page-types'))
    .option('--runs-dir <path>', 'Override runs directory', path.join(PROJECT_ROOT, 'runs'))
    .option('--profiles-dir <path>', 'Override browser profiles directory', path.join(PROJECT_ROOT, 'profiles'))
    .parse(process.argv);

  const o = program.opts<{
    urls?: string;
    file?: string;
    goal?: string;
    out?: string;
    autoClassify: boolean;
    skipUnmatched: boolean;
    matchOnly?: string;
    headless: boolean;
    gap: boolean;
    classifierModel?: string;
    archive?: boolean;
    archiveNotebook?: string;
    pageTypesDir: string;
    runsDir: string;
    profilesDir: string;
  }>();
  const positional = program.args.filter((a) => a.startsWith('http'));

  const urls: string[] = [];
  if (positional[0]) urls.push(positional[0]);
  if (o.urls) urls.push(...o.urls.split(',').map((s) => s.trim()).filter(Boolean));
  if (o.file) urls.push(...(await loadUrlsFromFile(o.file)));
  if (urls.length === 0) {
    program.help();
    process.exit(1);
  }

  let archiveOverride: 'on' | 'off' | undefined;
  if (o.archive === true) archiveOverride = 'on';
  else if (o.archive === false) archiveOverride = 'off';

  await orchestrate({
    urls,
    goal: o.goal,
    out: o.out ?? null,
    pageTypesDir: o.pageTypesDir,
    runsRoot: o.runsDir,
    profilesRoot: o.profilesDir,
    autoClassify: o.autoClassify,
    skipUnmatched: o.skipUnmatched,
    matchOnly: o.matchOnly ? o.matchOnly.split(',').map((s) => s.trim()) : null,
    headless: o.headless,
    noGap: !o.gap,
    classifierModel: o.classifierModel,
    archiveOverride,
    archiveNotebook: o.archiveNotebook,
  });
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

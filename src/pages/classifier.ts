import { spawn } from 'node:child_process';
import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output, stderr } from 'node:process';
import type { PageType } from './types.ts';

export function matchByPattern(url: string, types: PageType[]): PageType | null {
  for (const t of types) {
    for (const p of t.patterns) {
      if (p.test(url)) return t;
    }
  }
  return null;
}

export interface PageFingerprint {
  url: string;
  title: string;
  textPreview: string;
}

export interface ClassificationSuggestion {
  pageType: string | null;
  confidence: 'high' | 'medium' | 'low';
  reasoning: string;
}

export async function askLlmClassify(
  fingerprint: PageFingerprint,
  types: PageType[],
  model?: string,
): Promise<ClassificationSuggestion> {
  const catalog = types
    .map((t) => `- ${t.name}: ${t.summary}`)
    .join('\n');
  const sysPrompt = `You are a URL-to-page-type classifier. Given a list of page types (with one-line summaries) and a page fingerprint (URL, title, text excerpt), return JSON of the form {"pageType": <name or null>, "confidence": "high"|"medium"|"low", "reasoning": "<one sentence>"}. Return null when none of the listed types fits.

Available page types:
${catalog}`;
  const userMsg = `URL: ${fingerprint.url}
Title: ${fingerprint.title}

Text excerpt:
${fingerprint.textPreview.slice(0, 1500)}

Which page type fits?`;

  const args = [
    '-p',
    '--output-format', 'json',
    '--no-session-persistence',
    '--tools', '',
    '--system-prompt', sysPrompt,
    ...(model ? ['--model', model] : []),
    userMsg,
  ];
  return new Promise<ClassificationSuggestion>((resolve, reject) => {
    const child = spawn('claude', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (b: Buffer) => (out += b.toString('utf8')));
    child.stderr.on('data', (b: Buffer) => (err += b.toString('utf8')));
    child.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`classifier claude exited ${code}: ${err.slice(0, 500)}`));
        return;
      }
      try {
        const envelope = JSON.parse(out);
        const text: string = envelope.result ?? envelope.text ?? out;
        const m = text.match(/\{[\s\S]*\}/);
        if (!m) throw new Error(`no JSON in classifier output: ${text.slice(0, 200)}`);
        const parsed = JSON.parse(m[0]) as ClassificationSuggestion;
        resolve(parsed);
      } catch (e) {
        reject(e);
      }
    });
  });
}

export type UnmatchedDecision =
  | { action: 'use'; pageType: PageType }
  | { action: 'skip'; reason: string };

export interface ResolveOptions {
  autoClassify: boolean;
  skipUnmatched: boolean;
  classifierModel?: string;
}

export async function resolveUnmatched(
  fingerprint: PageFingerprint,
  types: PageType[],
  opts: ResolveOptions,
): Promise<UnmatchedDecision> {
  if (opts.skipUnmatched) {
    return { action: 'skip', reason: 'skip-unmatched flag' };
  }

  let suggestion: ClassificationSuggestion | null = null;
  try {
    suggestion = await askLlmClassify(fingerprint, types, opts.classifierModel);
  } catch (e) {
    stderr.write(`[classifier error] ${(e as Error).message}\n`);
  }

  if (opts.autoClassify) {
    if (suggestion?.pageType) {
      const t = types.find((x) => x.name === suggestion!.pageType);
      if (t) return { action: 'use', pageType: t };
    }
    return { action: 'skip', reason: 'auto-classify: no match' };
  }

  // interactive
  stderr.write(`\n--- Unmatched URL ---\n`);
  stderr.write(`URL: ${fingerprint.url}\n`);
  stderr.write(`Title: ${fingerprint.title}\n`);
  if (suggestion) {
    stderr.write(
      `Classifier suggests: ${suggestion.pageType ?? '(none)'}  (confidence: ${
        suggestion.confidence
      })\n  ${suggestion.reasoning}\n`,
    );
  }
  stderr.write(`\nAvailable page types:\n`);
  types.forEach((t, i) => stderr.write(`  ${i + 1}. ${t.name}\n`));
  stderr.write(`\n[P]roceed with suggestion / [O]ther (pick number) / [S]kip: `);

  const rl = readline.createInterface({ input, output });
  const ans = (await rl.question('')).trim().toLowerCase();
  rl.close();

  if (ans === 's' || ans === 'skip') {
    return { action: 'skip', reason: 'user skipped' };
  }
  if (ans === 'p' || ans === 'proceed' || ans === '') {
    if (suggestion?.pageType) {
      const t = types.find((x) => x.name === suggestion!.pageType);
      if (t) return { action: 'use', pageType: t };
    }
    return { action: 'skip', reason: 'no suggestion to accept' };
  }
  const n = Number(ans);
  if (Number.isInteger(n) && n >= 1 && n <= types.length) {
    return { action: 'use', pageType: types[n - 1] };
  }
  if (ans === 'o' || ans === 'other') {
    const rl2 = readline.createInterface({ input, output });
    const pick = (await rl2.question('Page type number: ')).trim();
    rl2.close();
    const k = Number(pick);
    if (Number.isInteger(k) && k >= 1 && k <= types.length) {
      return { action: 'use', pageType: types[k - 1] };
    }
  }
  return { action: 'skip', reason: 'unrecognized input' };
}

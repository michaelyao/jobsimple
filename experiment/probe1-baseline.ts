import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { EXP_DIR, launchPersistent, nowStamp } from './lib/browser.ts';
import { detectCaptcha, extractTitle, looksLikeListing } from './lib/detect.ts';

interface Result {
  i: number;
  url: string;
  status?: number | null;
  captcha?: boolean;
  captchaMarker?: string | null;
  title?: string | null;
  pass?: boolean;
  htmlBytes?: number;
  dom?: string;
  screenshot?: string;
  error?: string;
}

async function loadUrls(): Promise<string[]> {
  const txt = await fs.readFile(path.join(EXP_DIR, 'urls.txt'), 'utf8');
  return txt.split('\n').map((s) => s.trim()).filter(Boolean);
}

async function main() {
  const stamp = nowStamp();
  const runDir = path.join(EXP_DIR, 'runs', stamp, 'probe1');
  await fs.mkdir(runDir, { recursive: true });

  const urls = await loadUrls();
  console.log(`[probe1] ${urls.length} URLs`);
  console.log(`[probe1] run dir: ${runDir}`);

  const context = await launchPersistent({ profileSubdir: 'probe1', headless: false });
  const page = context.pages()[0] ?? (await context.newPage());

  const results: Result[] = [];

  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    const r: Result = { i: i + 1, url: u };
    console.log(`\n[probe1] ${r.i}/${urls.length} → ${u}`);
    try {
      const resp = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      r.status = resp?.status() ?? null;
      await page.waitForTimeout(10_000);

      const html = await page.content();
      const cap = detectCaptcha(html);
      const title = extractTitle(html);
      r.captcha = cap.detected;
      r.captchaMarker = cap.marker ?? null;
      r.title = title;
      r.htmlBytes = html.length;
      r.pass = !cap.detected && looksLikeListing(title);

      const domPath = path.join(runDir, `dom-${r.i}.html`);
      const shotPath = path.join(runDir, `page-${r.i}.png`);
      await fs.writeFile(domPath, html);
      await page.screenshot({ path: shotPath, fullPage: false });
      r.dom = path.relative(EXP_DIR, domPath);
      r.screenshot = path.relative(EXP_DIR, shotPath);

      console.log(
        `  status=${r.status} captcha=${r.captcha}${
          r.captchaMarker ? ' (' + r.captchaMarker + ')' : ''
        } pass=${r.pass}`,
      );
      console.log(`  title="${(title ?? '').slice(0, 100)}"`);
    } catch (err: unknown) {
      r.error = err instanceof Error ? err.message : String(err);
      console.log(`  ERROR ${r.error}`);
    }

    results.push(r);

    if (i < urls.length - 1) {
      const wait = 30_000 + Math.random() * 30_000;
      console.log(`  sleep ${(wait / 1000).toFixed(0)}s`);
      await page.waitForTimeout(wait);
    }
  }

  const passing = results.filter((r) => r.pass).length;

  const report = [
    `# Probe 1 — Patchright baseline`,
    ``,
    `- Timestamp: ${stamp}`,
    `- Profile: experiment/profile/probe1`,
    `- Patchright: see package.json (^1.59.4)`,
    `- Headed Chromium, no humanization, no CAPTCHA solver, home IP.`,
    ``,
    `## Result: ${passing}/${urls.length} passing`,
    ``,
    `Pass = no CAPTCHA marker in DOM AND title looks like a listing.`,
    ``,
    `| # | Status | CAPTCHA | Marker | Pass | Title |`,
    `| - | ------ | ------- | ------ | ---- | ----- |`,
    ...results.map(
      (r) =>
        `| ${r.i} | ${r.status ?? r.error ?? '-'} | ${r.captcha ?? '-'} | ${
          r.captchaMarker ?? ''
        } | ${r.pass ?? '-'} | ${(r.title ?? '').slice(0, 70).replace(/\|/g, '/')} |`,
    ),
    ``,
    `## URLs`,
    ...results.map((r) => `${r.i}. ${r.url}`),
    ``,
    `## Raw JSON`,
    '```json',
    JSON.stringify(results, null, 2),
    '```',
  ].join('\n');

  const reportPath = path.join(runDir, 'report.md');
  await fs.writeFile(reportPath, report);
  console.log(`\n[probe1] ${passing}/${urls.length} passing`);
  console.log(`[probe1] report: ${reportPath}`);

  await context.close();

  if (passing >= 3) process.exit(0);
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

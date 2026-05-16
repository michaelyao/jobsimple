import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import matter from 'gray-matter';
import type { PageType, PageTypeMeta } from './types.ts';

function firstParagraph(md: string): string {
  const stripped = md.replace(/^#+\s.*$/gm, '').trim();
  const para = stripped.split(/\n\s*\n/).find((p) => p.trim().length > 0) ?? '';
  return para.replace(/\s+/g, ' ').trim().slice(0, 300);
}

export async function loadPageType(dir: string): Promise<PageType> {
  const name = path.basename(dir);
  const rawInstruction = await fs.readFile(path.join(dir, 'instruction.md'), 'utf8');
  const parsed = matter(rawInstruction);
  const meta = (parsed.data ?? {}) as PageTypeMeta;
  const instruction = parsed.content.trim();

  const patternsRaw = JSON.parse(
    await fs.readFile(path.join(dir, 'url-patterns.json'), 'utf8'),
  ) as string[];
  const patterns = patternsRaw.map((p) => new RegExp(p));

  let examples: string[] = [];
  const examplesDir = path.join(dir, 'examples');
  try {
    const files = await fs.readdir(examplesDir);
    examples = await Promise.all(
      files
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => fs.readFile(path.join(examplesDir, f), 'utf8').then((s) => s.trim())),
    );
  } catch {
    /* no examples */
  }

  return {
    name,
    dir,
    patterns,
    instruction,
    examples,
    meta,
    summary: firstParagraph(instruction),
  };
}

export async function loadAllPageTypes(rootDir: string): Promise<PageType[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => path.join(rootDir, e.name));
  const types = await Promise.all(dirs.map((d) => loadPageType(d)));
  types.sort((a, b) => a.name.localeCompare(b.name));
  return types;
}

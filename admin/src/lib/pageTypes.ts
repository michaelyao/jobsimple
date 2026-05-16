import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const ROOT = process.env.JOBSIMPLE_PAGE_TYPES_DIR ?? '/app/page-types';

export interface PageTypeFile {
  name: string;
  instruction: string;
  urlPatterns: string[];
  examples: { filename: string; content: string }[];
}

function safeName(name: string): string {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
    throw new Error(
      `invalid page-type name: ${name}. use a-z 0-9 - _ (1-64 chars, start with alphanumeric).`,
    );
  }
  return name;
}

export function rootDir(): string {
  return ROOT;
}

export async function listNames(): Promise<string[]> {
  try {
    const entries = await fs.readdir(ROOT, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch (e: any) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
}

export async function load(name: string): Promise<PageTypeFile> {
  const dir = path.join(ROOT, safeName(name));
  const instructionPath = path.join(dir, 'instruction.md');
  const patternsPath = path.join(dir, 'url-patterns.json');
  let instruction = '';
  try {
    instruction = await fs.readFile(instructionPath, 'utf8');
  } catch {
    /* new */
  }
  let urlPatterns: string[] = [];
  try {
    urlPatterns = JSON.parse(await fs.readFile(patternsPath, 'utf8'));
  } catch {
    /* new */
  }
  const examples: PageTypeFile['examples'] = [];
  try {
    const exDir = path.join(dir, 'examples');
    const exFiles = await fs.readdir(exDir);
    for (const f of exFiles.filter((x) => x.endsWith('.json')).sort()) {
      examples.push({
        filename: f,
        content: await fs.readFile(path.join(exDir, f), 'utf8'),
      });
    }
  } catch {
    /* none */
  }
  return { name, instruction, urlPatterns, examples };
}

export async function save(pt: {
  name: string;
  instruction: string;
  urlPatterns: string[];
}): Promise<void> {
  const dir = path.join(ROOT, safeName(pt.name));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'instruction.md'), pt.instruction);
  await fs.writeFile(path.join(dir, 'url-patterns.json'), JSON.stringify(pt.urlPatterns, null, 2) + '\n');
}

export async function remove(name: string): Promise<void> {
  const dir = path.join(ROOT, safeName(name));
  await fs.rm(dir, { recursive: true, force: true });
}

export async function exists(name: string): Promise<boolean> {
  try {
    await fs.stat(path.join(ROOT, safeName(name)));
    return true;
  } catch {
    return false;
  }
}

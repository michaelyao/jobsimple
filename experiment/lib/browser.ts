import { chromium, type BrowserContext } from 'patchright';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const LIB_DIR = path.dirname(__filename);
export const EXP_DIR = path.resolve(LIB_DIR, '..');

export async function launchPersistent(opts: {
  profileSubdir: string;
  headless?: boolean;
}): Promise<BrowserContext> {
  const profileDir = path.join(EXP_DIR, 'profile', opts.profileSubdir);
  await fs.mkdir(profileDir, { recursive: true });
  return chromium.launchPersistentContext(profileDir, {
    headless: opts.headless ?? false,
    viewport: null,
  });
}

export function nowStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

import { chromium, type BrowserContext, type Page } from 'patchright';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';

export interface BrowserHandle {
  context: BrowserContext;
  page: Page;
  close(): Promise<void>;
}

export async function launchBrowser(opts: {
  profileRoot: string;
  profileName: string;
  headless?: boolean;
}): Promise<BrowserHandle> {
  const profileDir = path.join(opts.profileRoot, opts.profileName);
  await fs.mkdir(profileDir, { recursive: true });
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: opts.headless ?? false,
    viewport: null,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return {
    context,
    page,
    close: () => context.close(),
  };
}

import type { Page } from 'patchright';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { PageType } from '../pages/types.ts';
import { pageToMarkdown } from './markdown.ts';
import { buildNoteContent } from './embed.ts';
import { save } from './x8note.ts';
import type { ArchiveResult, EmbedMode } from './types.ts';

export interface ArchiveOpts {
  page: Page;
  pageType: PageType;
  extractedData: unknown;
  goal: string;
  cliOverride?: 'on' | 'off' | undefined;
  cliNotebook?: string;
  runDir?: string;
}

export interface ArchivePolicy {
  enabled: boolean;
  notebook?: string;
  keywords?: string[];
  contentType?: 'article' | 'document' | 'research' | 'general' | 'transcript';
  embedMode: EmbedMode;
}

export function resolvePolicy(
  pageType: PageType,
  cliOverride: 'on' | 'off' | undefined,
  cliNotebook: string | undefined,
): ArchivePolicy {
  const m = pageType.meta;
  let enabled: boolean;
  if (cliOverride === 'on') enabled = true;
  else if (cliOverride === 'off') enabled = false;
  else enabled = m.archive !== false; // default-on unless explicit false

  const notebook = cliNotebook ?? m.archiveNotebook;
  const keywords = m.archiveKeywords;
  const contentType = m.archiveContentType;
  const embedMode: EmbedMode = m.archiveEmbedData ?? 'frontmatter';

  return { enabled, notebook, keywords, contentType, embedMode };
}

export async function archivePage(opts: ArchiveOpts): Promise<ArchiveResult | null> {
  const policy = resolvePolicy(opts.pageType, opts.cliOverride, opts.cliNotebook);
  if (!policy.enabled) return null;

  const baseUrl = process.env.X8NOTE_BASE_URL ?? 'https://note.studiox8.com';
  const apiKey = process.env.X8NOTE_API_KEY;

  const article = await pageToMarkdown(opts.page);
  const content = buildNoteContent({
    article,
    extractedData: opts.extractedData,
    embedMode: policy.embedMode,
    pageType: opts.pageType.name,
    goal: opts.goal,
  });

  // best-effort local backup
  if (opts.runDir) {
    try {
      await fs.mkdir(opts.runDir, { recursive: true });
      await fs.writeFile(path.join(opts.runDir, 'archive.md'), content);
    } catch {
      /* ignore */
    }
  }

  return save({
    baseUrl,
    apiKey,
    notebook: policy.notebook,
    title: article.title,
    content,
    sourceUrl: article.url,
    imageUrls: article.imageUrls,
    keywords: policy.keywords,
    contentType: policy.contentType,
  });
}

// Agent-controlled archival: the in-flow form-fill agent calls this via the
// `archive_page` MCP tool to capture the current page (typically the
// Overview/job-description tab) without needing a PageType context.
export async function archiveCurrent(opts: {
  page: Page;
  notebook?: string;
  embedMode?: EmbedMode;
  contentType?: 'article' | 'document' | 'research' | 'general' | 'transcript';
  keywords?: string[];
  // Surfaced at the top of the archived note for human readers — the agent
  // reads these off the page header and passes them in via archive_page.
  company?: string;
  jobTitle?: string;
}): Promise<ArchiveResult> {
  const baseUrl = process.env.X8NOTE_BASE_URL ?? 'https://note.studiox8.com';
  const apiKey = process.env.X8NOTE_API_KEY;
  const article = await pageToMarkdown(opts.page);

  // Prepend a visible header so the note's body opens with the key identifiers
  // (the YAML frontmatter has source_url too, but it's metadata; humans want
  // url/company/title visible at the top of the prose).
  const headerLines: string[] = [];
  if (opts.jobTitle || opts.company) {
    const titleLine = [opts.jobTitle, opts.company].filter(Boolean).join(' @ ');
    headerLines.push(`# ${titleLine}`, '');
  }
  headerLines.push(`> **Source:** ${article.url}`);
  if (opts.company) headerLines.push(`> **Company:** ${opts.company}`);
  if (opts.jobTitle) headerLines.push(`> **Job Title:** ${opts.jobTitle}`);
  headerLines.push('', '---', '');
  const articleWithHeader = {
    ...article,
    markdown: `${headerLines.join('\n')}\n${article.markdown}`,
    title:
      opts.jobTitle && opts.company
        ? `${opts.jobTitle} @ ${opts.company}`
        : opts.jobTitle ?? opts.company ?? article.title,
  };

  const content = buildNoteContent({
    article: articleWithHeader,
    extractedData: null,
    embedMode: opts.embedMode ?? 'frontmatter',
    pageType: 'agent-archive',
    goal: 'agent-controlled archival',
  });
  return save({
    baseUrl,
    apiKey,
    notebook: opts.notebook,
    title: articleWithHeader.title,
    content,
    sourceUrl: article.url,
    imageUrls: article.imageUrls,
    keywords: opts.keywords,
    contentType: opts.contentType,
  });
}

import type { Page } from 'patchright';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import type { ArticleData } from './types.ts';

function makeTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '_',
    linkStyle: 'inlined',
  });
  // strip noisy tags
  td.remove(['script', 'style', 'noscript', 'iframe']);
  td.addRule('drop-svg', { filter: 'svg' as any, replacement: () => '' });
  // keep image alt, src
  td.addRule('keep-img', {
    filter: 'img',
    replacement: (_content, node) => {
      const el = node as HTMLImageElement;
      const src = el.getAttribute('src') ?? '';
      const alt = (el.getAttribute('alt') ?? '').replace(/\n/g, ' ').trim();
      if (!src) return '';
      return `![${alt}](${src})`;
    },
  });
  return td;
}

function collectImageUrls(html: string, baseUrl: string): string[] {
  const dom = new JSDOM(html, { url: baseUrl });
  const imgs = dom.window.document.querySelectorAll('img');
  const urls: string[] = [];
  const seen = new Set<string>();
  imgs.forEach((img) => {
    const src = img.getAttribute('src');
    if (!src) return;
    let abs: string;
    try {
      abs = new URL(src, baseUrl).toString();
    } catch {
      return;
    }
    if (abs.startsWith('data:')) return;
    if (seen.has(abs)) return;
    seen.add(abs);
    urls.push(abs);
  });
  return urls;
}

export async function pageToMarkdown(page: Page): Promise<ArticleData> {
  const url = page.url();
  const html = await page.content();
  const dom = new JSDOM(html, { url });

  let title = dom.window.document.title || url;
  let excerpt = '';
  let cleanHtml: string;
  let usedReadability = false;

  try {
    const reader = new Readability(dom.window.document.cloneNode(true) as Document, {
      keepClasses: false,
    });
    const article = reader.parse();
    if (article && article.content && article.content.length > 200) {
      title = (article.title && article.title.trim()) || title;
      excerpt = (article.excerpt ?? '').trim();
      cleanHtml = article.content;
      usedReadability = true;
    } else {
      cleanHtml = dom.window.document.body?.innerHTML ?? html;
    }
  } catch {
    cleanHtml = dom.window.document.body?.innerHTML ?? html;
  }

  const td = makeTurndown();
  const markdown = td.turndown(cleanHtml).trim();

  const imageUrls = collectImageUrls(cleanHtml, url);

  return {
    title: title.trim(),
    markdown,
    imageUrls,
    excerpt: excerpt.slice(0, 280),
    url,
  };
}

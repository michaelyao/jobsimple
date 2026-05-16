import type { ArchiveResult } from './types.ts';

export interface SaveOptions {
  baseUrl: string;
  apiKey?: string;
  notebook?: string;
  title: string;
  content: string;
  sourceUrl: string;
  imageUrls?: string[];
  keywords?: string[];
  contentType?: 'article' | 'document' | 'research' | 'general' | 'transcript';
}

export async function save(opts: SaveOptions): Promise<ArchiveResult> {
  const useNotes = !!opts.notebook;
  if (useNotes && !opts.apiKey) {
    return {
      ok: false,
      endpoint: 'notes',
      error: `archiveNotebook is set ('${opts.notebook}') but X8NOTE_API_KEY env var is missing — set it to use /api/notes, or unset archiveNotebook to use /api/save-article instead.`,
    };
  }

  if (useNotes) {
    return saveViaNotes(opts);
  }
  return saveViaSaveArticle(opts);
}

async function saveViaSaveArticle(opts: SaveOptions): Promise<ArchiveResult> {
  const url = `${trimSlash(opts.baseUrl)}/api/save-article`;
  const body = {
    title: opts.title,
    url: opts.sourceUrl,
    content: opts.content,
    imageUrls: opts.imageUrls ?? [],
  };
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text();
    return {
      ok: false,
      endpoint: 'save-article',
      error: `x8note ${resp.status}: ${text.slice(0, 300)}`,
    };
  }
  const json = (await resp.json()) as {
    success?: boolean;
    data?: { noteId?: string; notebook?: string; imagesUploaded?: number; duplicate?: boolean };
    error?: string;
  };
  if (!json.success || !json.data?.noteId) {
    return {
      ok: false,
      endpoint: 'save-article',
      error: json.error ?? `unexpected response shape: ${JSON.stringify(json).slice(0, 300)}`,
    };
  }
  return {
    ok: true,
    endpoint: 'save-article',
    noteId: json.data.noteId,
    noteUrl: `${trimSlash(opts.baseUrl)}/notes/${json.data.noteId}`,
    duplicate: !!json.data.duplicate,
    imagesUploaded: json.data.imagesUploaded ?? 0,
  };
}

async function saveViaNotes(opts: SaveOptions): Promise<ArchiveResult> {
  const url = `${trimSlash(opts.baseUrl)}/api/notes`;
  const body: Record<string, unknown> = {
    title: opts.title,
    content: opts.content,
    notebook: opts.notebook,
    source_url: opts.sourceUrl,
  };
  if (opts.keywords && opts.keywords.length > 0) body.keywords = opts.keywords;
  if (opts.contentType) body.content_type = opts.contentType;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': opts.apiKey!,
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text();
    return {
      ok: false,
      endpoint: 'notes',
      error: `x8note ${resp.status}: ${text.slice(0, 300)}`,
    };
  }
  const json = (await resp.json()) as {
    success?: boolean;
    data?: { id?: string; title?: string };
    error?: string;
  };
  if (!json.success || !json.data?.id) {
    return {
      ok: false,
      endpoint: 'notes',
      error: json.error ?? `unexpected response shape: ${JSON.stringify(json).slice(0, 300)}`,
    };
  }
  return {
    ok: true,
    endpoint: 'notes',
    noteId: json.data.id,
    noteUrl: `${trimSlash(opts.baseUrl)}/notes/${json.data.id}`,
    duplicate: false,
  };
}

function trimSlash(s: string): string {
  return s.endsWith('/') ? s.slice(0, -1) : s;
}

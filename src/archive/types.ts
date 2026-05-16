export interface ArticleData {
  title: string;
  markdown: string;
  imageUrls: string[];
  excerpt: string;
  url: string;
}

export type EmbedMode = 'frontmatter' | 'fenced' | 'none';

export interface ArchiveResultOk {
  ok: true;
  noteId: string;
  noteUrl: string;
  duplicate: boolean;
  imagesUploaded?: number;
  endpoint: 'save-article' | 'notes';
}

export interface ArchiveResultErr {
  ok: false;
  error: string;
  endpoint: 'save-article' | 'notes';
}

export type ArchiveResult = ArchiveResultOk | ArchiveResultErr;

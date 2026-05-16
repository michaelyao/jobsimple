import type { ArticleData, EmbedMode } from './types.ts';

function toYaml(value: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    if (/^[\w.\-+/:@ ]+$/.test(value) && !value.match(/^(true|false|null|yes|no|on|off|\d)/i)) {
      return value;
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((v) => {
        if (v !== null && typeof v === 'object') {
          return `${pad}-\n${toYaml(v, indent + 1)}`;
        }
        return `${pad}- ${toYaml(v, indent)}`;
      })
      .join('\n');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
        }
        if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') {
          return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
        }
        if (Array.isArray(v)) {
          if (v.length === 0) return `${pad}${k}: []`;
          return `${pad}${k}: ${JSON.stringify(v)}`;
        }
        return `${pad}${k}: ${toYaml(v, indent)}`;
      })
      .join('\n');
  }
  return JSON.stringify(value);
}

export interface BuildNoteOpts {
  article: ArticleData;
  extractedData: unknown;
  embedMode: EmbedMode;
  pageType: string;
  goal?: string;
}

export function buildNoteContent(opts: BuildNoteOpts): string {
  const { article, extractedData, embedMode, pageType, goal } = opts;
  const baseBody = article.markdown.trim();

  if (embedMode === 'none') {
    return baseBody;
  }

  if (embedMode === 'frontmatter') {
    const meta: Record<string, unknown> = {
      source_url: article.url,
      page_type: pageType,
      archived_at: new Date().toISOString(),
    };
    if (goal) meta.goal = goal;
    if (extractedData !== undefined && extractedData !== null) {
      meta.jobsimple_data = extractedData;
    }
    return `---\n${toYaml(meta)}\n---\n\n${baseBody}\n`;
  }

  // 'fenced'
  const block =
    extractedData !== undefined && extractedData !== null
      ? `\n\n## Extracted data\n\n\`\`\`json\n${JSON.stringify(extractedData, null, 2)}\n\`\`\`\n`
      : '';
  return `${baseBody}${block}`;
}

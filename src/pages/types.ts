export interface PageTypeMeta {
  model?: string;
  maxToolCalls?: number;
  maxSeconds?: number;
  defaultGoal?: string;
  archive?: boolean;
  archiveNotebook?: string;
  archiveKeywords?: string[];
  archiveContentType?: 'article' | 'document' | 'research' | 'general' | 'transcript';
  archiveEmbedData?: 'frontmatter' | 'fenced' | 'none';
  // Person-data injection: when set, the orchestrator reads each file from
  // ./person-data/ and appends a "# Person data" section to the system prompt.
  // `personDataResume` resolves to an absolute path the agent can pass to the
  // `upload` tool. Only used by form-fill page-types (e.g. ashby-application-fill).
  personDataFiles?: string[];
  personDataResume?: string;
}

export interface PageType {
  name: string;
  dir: string;
  patterns: RegExp[];
  instruction: string;
  examples: string[];
  meta: PageTypeMeta;
  summary: string;
}

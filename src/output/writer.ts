import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface ArchiveRecord {
  endpoint: 'save-article' | 'notes';
  noteId?: string;
  noteUrl?: string;
  duplicate?: boolean;
  imagesUploaded?: number;
  error?: string;
  archivedDespite?: string;
}

export interface ResultRecord {
  url: string;
  pageType: string | null;
  goal: string;
  status: 'ok' | 'no_submit' | 'budget_exceeded' | 'timeout' | 'crashed' | 'skipped';
  data: unknown;
  toolCalls: number;
  modelMessages: number;
  elapsedMs: number;
  errors: string[];
  runDir?: string;
  archive?: ArchiveRecord;
}

export class JsonlWriter {
  private filePath: string | null;
  constructor(filePath: string | null) {
    this.filePath = filePath;
  }
  static async create(filePath: string | null): Promise<JsonlWriter> {
    if (filePath) {
      await fs.mkdir(path.dirname(path.resolve(filePath)), { recursive: true });
      await fs.writeFile(filePath, '');
    }
    return new JsonlWriter(filePath);
  }
  async write(record: ResultRecord): Promise<void> {
    const line = JSON.stringify(record) + '\n';
    if (this.filePath) {
      await fs.appendFile(this.filePath, line);
    } else {
      process.stdout.write(line);
    }
  }
}

import type { Page } from 'patchright';
import { takeSnapshot, formatSnapshotForModel, locatorForRef } from '../browser/snapshot.ts';

export interface SubmittedPayload {
  data: unknown;
  at: number;
}

export interface AskHumanRequest {
  question: string;
  context?: string;
  options?: string[];
  category?: 'person_fact' | 'page_mechanic' | 'job_specific';
}

export interface AskedQA extends AskHumanRequest {
  answer: string;
  resolution: 'answered' | 'skipped' | 'later';
}

export type AskHumanPrompt = (req: AskHumanRequest) => Promise<string>;

// Preview-fill: the agent emits a complete fill plan before any
// state-changing action. The human approves or rejects in the terminal.
// Type/upload/click_text are gated on `planApproved`.
export interface FillPlanEntry {
  field: string;
  ref?: string;
  action: 'type' | 'click' | 'click_text' | 'upload' | 'ask_human';
  value?: string;
  source: 'person-data' | 'qa-txt' | 'page-action' | 'ask-human-required';
  note?: string;
}

export type PlanPrompt = (entries: FillPlanEntry[]) => Promise<'approved' | 'rejected'>;

export class BrowserSession {
  readonly page: Page;
  toolCallCount = 0;
  readonly askedLog: AskedQA[] = [];
  // True while ask_human is blocked on human input. The runner's maxSeconds
  // budget skips elapsed time while this is true — otherwise the human's
  // thinking time eats the agent's run budget and we time out mid-question.
  askInFlight = false;
  // Preview-fill gate. False until propose_fill_plan returns approved.
  // Type/upload/click_text refuse to act while false. Set ONCE per URL run.
  planApproved = false;
  planRejected = false;
  proposedPlan: FillPlanEntry[] | null = null;
  // Job metadata captured from archive_page calls. Used by the end-of-run
  // application-summary writer to name the output file (company + title +
  // location). Falls back to URL host if not set.
  jobMetadata: { company?: string; jobTitle?: string; jobLocation?: string } = {};
  private _submitted: SubmittedPayload | null = null;
  private _onSubmit?: (p: SubmittedPayload) => void;
  private _askPrompt?: AskHumanPrompt;
  private _planPrompt?: PlanPrompt;

  constructor(page: Page, opts?: { askPrompt?: AskHumanPrompt; planPrompt?: PlanPrompt }) {
    this.page = page;
    this._askPrompt = opts?.askPrompt;
    this._planPrompt = opts?.planPrompt;
  }

  async proposeFillPlan(entries: FillPlanEntry[]): Promise<'approved' | 'rejected'> {
    if (!this._planPrompt) {
      throw new Error('propose_fill_plan called but no plan handler configured on this session');
    }
    this.proposedPlan = entries;
    this.askInFlight = true; // pause budget timer during human review
    try {
      const decision = await this._planPrompt(entries);
      if (decision === 'approved') this.planApproved = true;
      else this.planRejected = true;
      return decision;
    } finally {
      this.askInFlight = false;
    }
  }

  async askHuman(req: AskHumanRequest): Promise<{ answer: string; resolution: AskedQA['resolution'] }> {
    if (!this._askPrompt) {
      throw new Error('ask_human called but no prompt handler is configured on this session');
    }
    this.askInFlight = true;
    try {
      const raw = (await this._askPrompt(req)).trim();
      const resolution: AskedQA['resolution'] =
        raw.toLowerCase() === 'skip' ? 'skipped' :
        raw.toLowerCase() === 'later' ? 'later' :
        'answered';
      // record verbatim user input so the synth can decide what counts as durable
      this.askedLog.push({ ...req, answer: raw, resolution });
      return { answer: raw, resolution };
    } finally {
      this.askInFlight = false;
    }
  }

  get submitted() {
    return this._submitted;
  }

  whenSubmitted(): Promise<SubmittedPayload> {
    if (this._submitted) return Promise.resolve(this._submitted);
    return new Promise((resolve) => {
      this._onSubmit = resolve;
    });
  }

  recordSubmission(data: unknown) {
    const p = { data, at: Date.now() };
    this._submitted = p;
    this._onSubmit?.(p);
  }

  bumpToolCall() {
    this.toolCallCount++;
  }

  async snapshot() {
    const s = await takeSnapshot(this.page);
    return { snapshot: s, text: formatSnapshotForModel(s) };
  }

  locator(ref: string) {
    return locatorForRef(this.page, ref);
  }
}

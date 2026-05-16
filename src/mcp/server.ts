import * as http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { archiveCurrent } from '../archive/index.ts';
import type { BrowserSession, FillPlanEntry } from './session.ts';

export interface McpEndpoint {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

function ok(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}
function err(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true };
}

// Preview-fill gate: the three "fill" tools (type / upload / click_text)
// refuse to act until the human has approved a propose_fill_plan call.
// Returns null to allow the action, or an error response describing what
// the agent must do first.
function planGate(session: BrowserSession): ReturnType<typeof err> | null {
  if (session.planApproved) return null;
  if (session.planRejected) {
    return err(
      'The human rejected your fill plan. Stop. Call submit({filled: false, error: "user rejected fill plan"}) and do not attempt further fills.',
    );
  }
  return err(
    'Fill actions (type / upload / click_text) require an approved plan first. Call propose_fill_plan({entries: [...]}) with the complete list of fills you intend to execute — including ask_human entries for anything ambiguous. The human will review and approve (or reject) in the terminal. Read-only tools (snapshot, screenshot, extract_text, archive_page) and navigation tools (click, scroll, wait, navigate) do NOT require a plan.',
  );
}

// HTML input-type validation. Returns null when `text` is acceptable for the
// given `type`, or an error message describing why the agent should provide a
// differently-formatted value. We only validate types whose surface format is
// universally constrained by the browser — the rest accept free text.
function validateForInputType(type: string, text: string): string | null {
  switch (type) {
    case 'number': {
      // Accept integer / decimal / scientific; reject anything with currency
      // symbols, ranges, units, or trailing text. The browser would silently
      // coerce these to NaN.
      const n = Number(text.trim());
      if (text.trim() === '' || !Number.isFinite(n)) {
        return `field has type="number" — got "${text.slice(0, 60)}". Provide a single numeric value (digits and optional decimal point, no $, no commas, no units, no ranges). If the human gave a range or qualitative answer, pick one representative number or call ask_human to clarify.`;
      }
      return null;
    }
    case 'email':
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())) {
        return `field has type="email" — got "${text.slice(0, 60)}". Provide a single email address (contains @ and a domain).`;
      }
      return null;
    case 'tel':
      // Allow digits, +, -, (, ), spaces, dots. Reject letters/other prose.
      if (!/^[\d+\-() .]+$/.test(text.trim())) {
        return `field has type="tel" — got "${text.slice(0, 60)}". Provide a phone number (digits and +-() . only).`;
      }
      return null;
    case 'url':
      if (!/^https?:\/\//i.test(text.trim())) {
        return `field has type="url" — got "${text.slice(0, 60)}". Provide a full URL starting with http:// or https://.`;
      }
      return null;
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text.trim())) {
        return `field has type="date" — got "${text.slice(0, 60)}". Provide YYYY-MM-DD.`;
      }
      return null;
    case 'time':
      if (!/^\d{2}:\d{2}(:\d{2})?$/.test(text.trim())) {
        return `field has type="time" — got "${text.slice(0, 60)}". Provide HH:MM or HH:MM:SS.`;
      }
      return null;
    case 'datetime-local':
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text.trim())) {
        return `field has type="datetime-local" — got "${text.slice(0, 60)}". Provide YYYY-MM-DDTHH:MM.`;
      }
      return null;
    case 'month':
      if (!/^\d{4}-\d{2}$/.test(text.trim())) {
        return `field has type="month" — got "${text.slice(0, 60)}". Provide YYYY-MM.`;
      }
      return null;
    case 'week':
      if (!/^\d{4}-W\d{2}$/.test(text.trim())) {
        return `field has type="week" — got "${text.slice(0, 60)}". Provide YYYY-Www.`;
      }
      return null;
    case 'color':
      if (!/^#[0-9a-f]{6}$/i.test(text.trim())) {
        return `field has type="color" — got "${text.slice(0, 60)}". Provide a hex color like #ff0080.`;
      }
      return null;
    default:
      // text, search, password, hidden, etc. — accept any string.
      return null;
  }
}

function buildServer(session: BrowserSession): McpServer {
  const s = new McpServer({ name: 'jobsimple', version: '0.1.0' });

  s.registerTool(
    'snapshot',
    {
      description:
        'Capture the current page as a list of interactive elements with refs (e1, e2, ...) plus visible text. ALWAYS call this before any click/type tool, and again after any navigation or DOM-mutating action — refs are only stable within one snapshot.',
      inputSchema: {},
    },
    async () => {
      session.bumpToolCall();
      const { text } = await session.snapshot();
      return ok(text);
    },
  );

  s.registerTool(
    'screenshot',
    {
      description:
        'Capture a PNG screenshot of the visible viewport. Use only when visual context is needed beyond the snapshot (e.g. to identify a modal overlay).',
      inputSchema: {},
    },
    async () => {
      session.bumpToolCall();
      const buf = await session.page.screenshot({ type: 'png', fullPage: false });
      return {
        content: [
          { type: 'image' as const, data: buf.toString('base64'), mimeType: 'image/png' },
        ],
      };
    },
  );

  s.registerTool(
    'click',
    {
      description: 'Click the element with the given ref from the latest snapshot.',
      inputSchema: { ref: z.string().describe('ref id like e1, e7') },
    },
    async ({ ref }) => {
      session.bumpToolCall();
      try {
        await session.locator(ref).click({ timeout: 8000 });
        await session.page.waitForTimeout(500);
        return ok(`clicked ${ref}`);
      } catch (e) {
        return err(
          `click failed for ${ref}: ${(e as Error).message}. Call snapshot to refresh refs, then retry.`,
        );
      }
    },
  );

  s.registerTool(
    'type',
    {
      description:
        'Type text into a textbox/searchbox/combobox element by ref. The tool checks the target\'s HTML `type` attribute first: typing a non-numeric string into `type="number"` would silently coerce to NaN, an `@`-less string into `type="email"` would be invalid, etc. Such cases return an error describing the type so you can retry with a correctly-formatted value (or call `ask_human` if you don\'t know which value to use). After typing, the tool reads back the field\'s actual value and reports it in the success message — if the value is EMPTY despite a "successful" type, the page likely has a JS mask or validator rejecting the input format, and you should try a different format or use press_key for picker widgets rather than retrying the same input. For `type="date"`, the tool sets the value via JS directly (more reliable than keystroke-by-keystroke typing through custom masks).',
      inputSchema: {
        ref: z.string(),
        text: z.string(),
        clear: z.boolean().optional().describe('Clear field before typing. Default true.'),
      },
    },
    async ({ ref, text, clear }) => {
      session.bumpToolCall();
      const gated = planGate(session);
      if (gated) return gated;
      try {
        const loc = session.locator(ref);
        const inputType = await loc.evaluate((el) => {
          if (el.tagName !== 'INPUT') return null;
          return (el.getAttribute('type') || 'text').toLowerCase();
        });
        if (inputType) {
          const reject = validateForInputType(inputType, text);
          if (reject) return err(reject);
        }

        // For type="date" specifically, use JS to set value + dispatch input
        // and change events. Keystroke-by-keystroke typing into date inputs
        // is fragile — many sites use custom masks or split segments that
        // reject pasted strings, leading to digit-by-digit fallbacks that
        // burn tool calls. Direct value-set sidesteps all of that.
        if (inputType === 'date') {
          await loc.evaluate((el, v) => {
            const input = el as HTMLInputElement;
            input.value = v;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }, text);
        } else {
          if (clear !== false) await loc.fill('');
          await loc.type(text, { delay: 50 });
        }

        // VERIFY-AFTER-TYPE: read the field's actual value after the action
        // and report it back. Patchright "successfully" dispatching keystrokes
        // does NOT mean the page accepted them — JS-level masks, custom
        // pickers, etc. can silently reject input. Surfacing the actual value
        // lets the agent detect mismatch on attempt 1 instead of 8.
        let landed: string | null = null;
        try {
          landed = await loc.evaluate((el) => {
            const v = (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
            return typeof v === 'string' ? v : null;
          });
        } catch {
          /* element disappeared or not value-bearing — skip verification */
        }

        if (landed === null) {
          return ok(`typed ${text.length} chars into ${ref} (could not read value back to verify)`);
        }
        if (landed === text) {
          return ok(`typed ${text.length} chars into ${ref}; field value is now "${landed.slice(0, 80)}"`);
        }
        if (landed === '') {
          return ok(
            `typed ${text.length} chars into ${ref}, but the field is now EMPTY — the page likely has a JS mask or a custom widget overlay that rejected the input.

NEXT STEP — do NOT retry the same type call. Instead:
1. Call snapshot AND screenshot to see what's on screen now.
2. If a calendar / date picker overlay is now visible (month names like Jan/Feb/Mar/.../Dec, year arrows ← →, a highlighted day/month), STOP typing and drive the picker via clicks: click the year arrows to navigate to the target year, then click_text the target month name (e.g. \`click_text({text: "Jun"})\` or \`click_text({text: "Jun", near: "2027"})\` if multiple pickers are open). Press Escape after selection if the picker doesn't auto-close.
3. If a custom dropdown / autocomplete overlay appeared instead, click the matching suggestion via click_text or click on its ref.
4. If no overlay is visible, the field has an invisible input mask — try a different value format (e.g. dates: "MM/DD/YYYY" instead of "YYYY-MM-DD", phone: digits-only vs formatted) ONCE before pivoting to picker-style interaction or calling ask_human.

Whatever you do next, do NOT \`type\` the same value into the same ref again — that path has been ruled out.`,
          );
        }
        // Value present but different from what we typed — could be a benign
        // transform (autocomplete fill-in, dropdown selection, locale format).
        // Report so the agent can decide if it's acceptable.
        return ok(
          `typed ${text.length} chars into ${ref}; field value is now "${landed.slice(0, 80)}" (differs from typed input — the page may have transformed or autocompleted it).`,
        );
      } catch (e) {
        return err(
          `type failed for ${ref}: ${(e as Error).message}. Call snapshot to refresh refs, then retry.`,
        );
      }
    },
  );

  s.registerTool(
    'upload',
    {
      description:
        'Upload a file via the native file picker. Clicks the element at `ref` (an "Upload File" / "Choose File" button or label) and routes the OS file chooser to `file` (absolute path). Use this for resume / attachment uploads. The absolute file path is typically provided in the Person data section of your system prompt.',
      inputSchema: {
        ref: z.string().describe('ref id of the upload button/label, from the latest snapshot'),
        file: z.string().describe('Absolute path to the file to upload'),
      },
    },
    async ({ ref, file }) => {
      session.bumpToolCall();
      const gated = planGate(session);
      if (gated) return gated;
      try {
        const [chooser] = await Promise.all([
          session.page.waitForEvent('filechooser', { timeout: 10_000 }),
          session.locator(ref).click({ timeout: 8000 }),
        ]);
        await chooser.setFiles(file);
        await session.page.waitForTimeout(800);
        return ok(`uploaded ${file} via ${ref}`);
      } catch (e) {
        return err(
          `upload failed for ${ref} (${file}): ${(e as Error).message}. Verify the ref points to an upload trigger and the path exists.`,
        );
      }
    },
  );

  s.registerTool(
    'click_text',
    {
      description:
        'Click an element by its visible text. Use this for controls that the snapshot cannot see (e.g. Ashby\'s custom EEO radio widgets — Male/Female, race, veteran labels). For options whose label is non-unique (e.g. plain "Yes"/"No" used by multiple questions), set `near` to a snippet of the question text and the click is scoped to the smallest ancestor of that question containing exactly one matching option.',
      inputSchema: {
        text: z.string().describe('Visible text to click'),
        exact: z
          .boolean()
          .optional()
          .describe('Exact-match the text (default true). If false, substring match.'),
        near: z
          .string()
          .optional()
          .describe(
            'Disambiguating context text (e.g. the question text). Scopes the click to the smallest ancestor that contains the `near` text AND exactly one descendant matching `text`.',
          ),
      },
    },
    async ({ text, exact, near }) => {
      session.bumpToolCall();
      const gated = planGate(session);
      if (gated) return gated;
      const isExact = exact !== false;
      try {
        if (near) {
          // `near` is disambiguation context (a snippet of the question), so it
          // ALWAYS uses substring match — leaf nodes typically contain the whole
          // question text plus punctuation/asterisks (e.g. "Which best
          // describes your experience with cloud platforms such as AWS, Azure,
          // or GCP?*"), and forcing exact match here fails silently. `text`
          // (the option to click) still respects the `exact` flag.
          //
          // IMPORTANT: do NOT define named inner arrow functions inside this
          // callback. tsx/esbuild wraps them with `__name(...)` for stack-trace
          // naming, and `__name` isn't defined in the browser's evaluate
          // context — it crashes with "__name is not defined". Keep all logic
          // inline.
          const handle = await session.page.evaluateHandle(
            ({ near, text, exact }: { near: string; text: string; exact: boolean }) => {
              const leafs = Array.from(document.querySelectorAll('*')).filter(
                (el) => el.children.length === 0,
              );
              const nearEl = leafs.find((el) => (el.textContent ?? '').trim().includes(near));
              if (!nearEl) return null;
              let parent: Element | null = nearEl.parentElement;
              while (parent) {
                const hits = Array.from(parent.querySelectorAll('*')).filter((el) => {
                  if (el.children.length !== 0) return false;
                  const t = (el.textContent ?? '').trim();
                  return exact ? t === text : t.includes(text);
                });
                if (hits.length === 1) return hits[0];
                parent = parent.parentElement;
              }
              return null;
            },
            { near, text, exact: isExact },
          );
          const el = handle.asElement();
          if (!el) {
            return err(
              `no unique "${text}" found near "${near}". Try a more specific near= snippet, or use extract_text to inspect the surrounding labels.`,
            );
          }
          await el.click({ timeout: 8000 });
        } else {
          await session.page.getByText(text, { exact: isExact }).first().click({ timeout: 8000 });
        }
        await session.page.waitForTimeout(500);
        return ok(`clicked text "${text}"${near ? ` near "${near}"` : ''}`);
      } catch (e) {
        return err(`click_text failed for "${text}": ${(e as Error).message}`);
      }
    },
  );

  s.registerTool(
    'select_option',
    {
      description:
        'Select an option from a NATIVE HTML <select> element by visible label (or value attribute). Snapshot annotates these as `<native-select>` next to the role=combobox. For native <select> use this tool — `click_text` does NOT work because <option> elements aren\'t in the DOM when the select is closed. For CUSTOM dropdown widgets (combobox without the <native-select> tag — Workable autocompletes, Workday picklists, etc.), use `click` + `click_text` instead. The tool reads back the selected option to verify.',
      inputSchema: {
        ref: z.string().describe('ref of the <select> element from the snapshot'),
        label: z
          .string()
          .optional()
          .describe('Visible text of the option to pick (preferred — most readable).'),
        value: z
          .string()
          .optional()
          .describe('The option\'s value attribute (use when the visible label is generic, e.g. label="Male" but value="M").'),
      },
    },
    async ({ ref, label, value }) => {
      session.bumpToolCall();
      const gated = planGate(session);
      if (gated) return gated;
      if (!label && !value) return err('select_option requires either `label` or `value`.');
      try {
        const loc = session.locator(ref);
        // Patchright's selectOption matches by label, value, or index. Prefer
        // label (what the agent sees). Fall back to value if label fails.
        try {
          if (label) await loc.selectOption({ label });
          else await loc.selectOption({ value: value! });
        } catch (firstErr) {
          if (label && value) {
            try {
              await loc.selectOption({ value });
            } catch {
              throw firstErr;
            }
          } else {
            throw firstErr;
          }
        }
        // Verify what's selected by reading the chosen option back.
        const landed = await loc.evaluate((el) => {
          const sel = el as HTMLSelectElement;
          const opt = sel.options[sel.selectedIndex];
          return opt ? { text: opt.text, value: opt.value } : null;
        });
        if (!landed) return err(`select_option on ${ref} succeeded but no option appears selected. The element may not be a native <select>.`);
        return ok(`selected "${landed.text}" (value="${landed.value}") in ${ref}`);
      } catch (e) {
        return err(
          `select_option failed for ${ref}: ${(e as Error).message}. Confirm the ref is a <native-select> in the snapshot, and that "${label ?? value}" exactly matches one of its options. For non-native dropdowns, use click + click_text instead.`,
        );
      }
    },
  );

  s.registerTool(
    'press_key',
    {
      description:
        'Press a keyboard key. Useful for dismissing modals (Escape), submitting forms (Enter), tab navigation, etc.',
      inputSchema: { key: z.string().describe('Key name, e.g. Escape, Enter, Tab, ArrowDown') },
    },
    async ({ key }) => {
      session.bumpToolCall();
      await session.page.keyboard.press(key);
      await session.page.waitForTimeout(300);
      return ok(`pressed ${key}`);
    },
  );

  s.registerTool(
    'scroll',
    {
      description: 'Scroll the page up/down by a fraction of the viewport.',
      inputSchema: {
        direction: z.enum(['up', 'down']),
        amount: z.number().min(0.1).max(2).optional().describe('Fraction of viewport. Default 0.6.'),
      },
    },
    async ({ direction, amount }) => {
      session.bumpToolCall();
      const factor = amount ?? 0.6;
      await session.page.evaluate(
        ([dir, f]) => {
          const delta = (dir === 'down' ? 1 : -1) * window.innerHeight * (f as number);
          window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
        },
        [direction, factor] as const,
      );
      await session.page.waitForTimeout(400);
      return ok(`scrolled ${direction} by ${factor} viewports`);
    },
  );

  s.registerTool(
    'wait',
    {
      description: 'Wait either for a duration (ms) or for a CSS selector to appear.',
      inputSchema: {
        ms: z.number().min(0).max(30_000).optional(),
        selector: z.string().optional(),
      },
    },
    async ({ ms, selector }) => {
      session.bumpToolCall();
      if (selector) {
        try {
          await session.page.waitForSelector(selector, { timeout: ms ?? 10_000 });
          return ok(`selector ${selector} appeared`);
        } catch (e) {
          return err(`selector ${selector} did not appear: ${(e as Error).message}`);
        }
      }
      await session.page.waitForTimeout(ms ?? 1000);
      return ok(`waited ${ms ?? 1000}ms`);
    },
  );

  s.registerTool(
    'extract_text',
    {
      description:
        'Return the visible text of a sub-tree (by ref) or the entire page (if no ref). Cheap raw extraction for when the snapshot text preview is not enough.',
      inputSchema: { ref: z.string().optional() },
    },
    async ({ ref }) => {
      session.bumpToolCall();
      if (ref) {
        try {
          const t = await session.locator(ref).innerText({ timeout: 5000 });
          return ok(t.slice(0, 20_000));
        } catch (e) {
          return err(`extract_text failed for ${ref}: ${(e as Error).message}`);
        }
      }
      const t = await session.page.evaluate(() => document.body?.innerText ?? '');
      return ok(t.slice(0, 20_000));
    },
  );

  s.registerTool(
    'archive_page',
    {
      description:
        'Capture the current page as markdown and send to x8note. Use this for archiving the job-description view (e.g. on Ashby /application URLs, click the Overview tab first, then call this — lands the description in x8note before it expires). Whatever DOM the page is currently showing gets archived. Pass `company` and `jobTitle` (read from the page header) so the saved note has a clear title and a prominent header block with the source URL.',
      inputSchema: {
        notebook: z
          .string()
          .optional()
          .describe(
            'x8note notebook name. Default: "articles" (auth-free, with image upload). For job descriptions use "jobdescription" (requires X8NOTE_API_KEY env var, no image upload).',
          ),
        company: z
          .string()
          .optional()
          .describe('Company name as shown on the job page (e.g. "PHIL", "Lambda", "Homebase").'),
        jobTitle: z
          .string()
          .optional()
          .describe('Job title as shown on the job page (e.g. "AI Engineering Intern").'),
        jobLocation: z
          .string()
          .optional()
          .describe('Job location as shown on the job page (e.g. "San Francisco, CA", "Remote", "Los Angeles, CA"). Used to name the end-of-run application summary file.'),
        contentType: z
          .enum(['article', 'document', 'research', 'general', 'transcript'])
          .optional(),
        keywords: z.array(z.string()).optional(),
      },
    },
    async ({ notebook, company, jobTitle, jobLocation, contentType, keywords }) => {
      session.bumpToolCall();
      // Stash whatever the agent provided onto the session so the end-of-run
      // summary writer can name the file <company>+<title>+<location>.md.
      // Don't overwrite existing values with undefined.
      if (company) session.jobMetadata.company = company;
      if (jobTitle) session.jobMetadata.jobTitle = jobTitle;
      if (jobLocation) session.jobMetadata.jobLocation = jobLocation;
      try {
        const result = await archiveCurrent({
          page: session.page,
          notebook,
          company,
          jobTitle,
          contentType,
          keywords,
        });
        if (!result.ok) return err(`archive_page failed: ${result.error}`);
        const dup = result.duplicate ? ' (duplicate of existing note)' : '';
        return ok(`archived to x8note: ${result.noteUrl}${dup}`);
      } catch (e) {
        return err(`archive_page failed: ${(e as Error).message}`);
      }
    },
  );

  s.registerTool(
    'navigate',
    {
      description:
        'Navigate the current tab to a new URL (only use this if the page-type instruction tells you to follow a link to another page).',
      inputSchema: { url: z.string().url() },
    },
    async ({ url }) => {
      session.bumpToolCall();
      const resp = await session.page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      await session.page.waitForTimeout(2_000);
      return ok(`navigated to ${url} (status ${resp?.status() ?? 'unknown'})`);
    },
  );

  s.registerTool(
    'propose_fill_plan',
    {
      description:
        'Propose the complete list of fill actions you intend to take on this form, then wait for human approval. Required before any type / upload / click_text call (those tools refuse to act until a plan is approved). Pass every intended action — text typing, file uploads, radio clicks, and ask_human entries for anything ambiguous. The human reviews the plan in the terminal and types `y` (approve) or `n` (reject). Returns "__APPROVED__" on approve or "__REJECTED__" on reject. Plan-once-per-run: after approval, the gate is open for all subsequent fills (refs shifting after upload is fine).',
      inputSchema: {
        entries: z
          .array(
            z.object({
              field: z.string().describe('Human-readable label for this fill, e.g. "Name", "AI/ML experience", "Resume".'),
              ref: z.string().optional().describe('Snapshot ref like "e21" if known at plan time. May go stale after upload; that is OK.'),
              action: z.enum(['type', 'click', 'click_text', 'upload', 'ask_human']),
              value: z.string().optional().describe('What will be filled (omit for click without value or ask_human).'),
              source: z
                .enum(['person-data', 'qa-txt', 'page-action', 'ask-human-required'])
                .describe('Where the value came from: person-data (resume / inline person-data section), qa-txt (Q&A.txt lookup), page-action (derived from page content, e.g. midpoint of a posted range), ask-human-required (will be asked).'),
              note: z.string().optional().describe('Optional one-line reasoning the human will see.'),
            }),
          )
          .describe('Complete list of intended fills in execution order.'),
      },
    },
    async ({ entries }) => {
      session.bumpToolCall();
      try {
        const decision = await session.proposeFillPlan(entries as FillPlanEntry[]);
        return ok(decision === 'approved' ? '__APPROVED__' : '__REJECTED__');
      } catch (e) {
        return err(`propose_fill_plan failed: ${(e as Error).message}`);
      }
    },
  );

  s.registerTool(
    'ask_human',
    {
      description:
        'Ask the human for input you cannot determine yourself. Call this whenever person-data lacks an answer for a field, a label\'s semantic meaning is ambiguous, or you don\'t know what to do next. Three special return values: "__SKIP__" means leave the current field empty and continue; "__LATER__" means stop here and let the human finish in the browser; otherwise the human\'s verbatim answer.',
      inputSchema: {
        question: z.string().describe('Plain-English question shown to the human.'),
        context: z.string().optional().describe('Surrounding context (e.g. the form section, the question text on the page).'),
        options: z.array(z.string()).optional().describe('Suggested choices to present, e.g. ["A) live near hub", "B) prefer remote"].'),
        category: z
          .enum(['person_fact', 'page_mechanic', 'job_specific'])
          .optional()
          .describe(
            'Your guess at what kind of knowledge this is: person_fact = durable fact about the human (saved to Q&A.txt), page_mechanic = how this ATS works (folded into instruction.md), job_specific = one-off override (not saved).',
          ),
      },
    },
    async ({ question, context, options, category }) => {
      session.bumpToolCall();
      try {
        const { answer, resolution } = await session.askHuman({ question, context, options, category });
        if (resolution === 'skipped') return ok('__SKIP__');
        if (resolution === 'later') return ok('__LATER__');
        return ok(answer);
      } catch (e) {
        return err(`ask_human failed: ${(e as Error).message}`);
      }
    },
  );

  s.registerTool(
    'submit',
    {
      description:
        'Submit the final result for this URL. `data` is saved as-is to the output JSONL. Call this exactly once when you have finished extracting / acting. After calling submit, stop.',
      inputSchema: { data: z.unknown() },
    },
    async ({ data }) => {
      session.bumpToolCall();
      session.recordSubmission(data);
      return ok('submitted');
    },
  );

  return s;
}

export async function startMcpEndpoint(session: BrowserSession): Promise<McpEndpoint> {
  const token = randomBytes(24).toString('hex');
  const server = buildServer(session);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });
  await server.connect(transport);

  const debug = !!process.env.JOBSIMPLE_MCP_DEBUG;
  const httpServer = http.createServer((req, res) => {
    if (debug) {
      process.stderr.write(
        `[mcp] ${req.method} ${req.url} auth=${req.headers['authorization']?.slice(0, 30)} accept=${req.headers['accept']}\n`,
      );
    }
    if (!req.url?.startsWith('/mcp')) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const auth = req.headers['authorization'];
    if (auth !== `Bearer ${token}`) {
      if (debug) process.stderr.write(`[mcp] AUTH FAIL got=${auth}\n`);
      res.statusCode = 401;
      res.end('unauthorized');
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let parsed: unknown = undefined;
      if (body.length > 0) {
        try {
          parsed = JSON.parse(body);
        } catch {
          res.statusCode = 400;
          res.end('bad json');
          return;
        }
      }
      if (debug && parsed) {
        process.stderr.write(`[mcp] body: ${JSON.stringify(parsed).slice(0, 200)}\n`);
      }
      if (debug) {
        const origWriteHead = res.writeHead.bind(res);
        res.writeHead = (status: number, ...rest: any[]) => {
          process.stderr.write(`[mcp] >> writeHead ${status}\n`);
          return origWriteHead(status, ...rest);
        };
        const origEnd = res.end.bind(res);
        res.end = (chunk?: any, ...rest: any[]) => {
          if (chunk) process.stderr.write(`[mcp] >> end: ${String(chunk).slice(0, 200)}\n`);
          else process.stderr.write(`[mcp] >> end (no body)\n`);
          return origEnd(chunk, ...rest);
        };
        const origWrite = res.write.bind(res);
        res.write = (chunk: any, ...rest: any[]) => {
          process.stderr.write(`[mcp] >> write: ${String(chunk).slice(0, 200)}\n`);
          return origWrite(chunk, ...rest);
        };
      }
      transport.handleRequest(req, res, parsed).catch((e) => {
        if (debug) process.stderr.write(`[mcp] handleRequest error: ${(e as Error).message}\n`);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end(`mcp error: ${(e as Error).message}`);
        }
      });
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/mcp`;

  return {
    url,
    port,
    token,
    close: async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await server.close();
    },
  };
}

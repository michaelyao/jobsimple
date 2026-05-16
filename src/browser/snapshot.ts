import type { Page, Locator } from 'patchright';

export type EntryKind = 'tab' | 'form-field' | 'button' | 'link' | 'other';

export interface SnapshotEntry {
  ref: string;
  role: string;
  name: string;
  value?: string;
  tag: string;
  kind: EntryKind;
  selected?: boolean;
  required?: boolean;
  // The raw HTML `type` attribute for <input> elements. Surfaces in the
  // formatted snapshot so the agent knows e.g. e21 is type="number" — typing
  // a free-text string like "$30/hr" into a number field silently coerces
  // to NaN. Only set for inputs whose type isn't generic "text".
  inputType?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  entries: SnapshotEntry[];
  textPreview: string;
  text: string;
}

const REF_ATTR = 'data-jobsimple-ref';

const SCRIPT = `
(() => {
  const tagged = document.querySelectorAll('[${REF_ATTR}]');
  for (const el of tagged) el.removeAttribute('${REF_ATTR}');

  const SELECTORS = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select',
    '[role=button]', '[role=link]', '[role=textbox]', '[role=combobox]',
    '[role=checkbox]', '[role=radio]', '[role=menuitem]', '[role=tab]',
    '[role=switch]', '[role=slider]', '[role=searchbox]', '[contenteditable=true]',
    '[onclick]',
  ];
  const seen = new Set();
  const candidates = [];
  for (const sel of SELECTORS) {
    for (const el of document.querySelectorAll(sel)) {
      if (seen.has(el)) continue;
      seen.add(el);
      candidates.push(el);
    }
  }
  // Also pick up elements that have \`cursor: pointer\` computed style but no
  // semantic role/button — these are typically <div onclick> click-handler-
  // only widgets like custom date pickers (Workable), dropdown options
  // (Greenhouse autocompletes), and similar. Without this pass, those
  // controls don't get refs and the agent can't reach them.
  for (const el of document.querySelectorAll('*')) {
    if (seen.has(el)) continue;
    // Cheap pre-filter to avoid running getComputedStyle on every element.
    // Skip text-only leaves of common layout tags; we want elements small
    // enough to be plausible clickable controls.
    const tag = el.tagName;
    if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'META' || tag === 'LINK') continue;
    if (el.children.length > 10) continue; // unlikely a single click target
    const cs = getComputedStyle(el);
    if (cs.cursor === 'pointer') {
      seen.add(el);
      candidates.push(el);
    }
  }

  function visible(el) {
    if (!(el instanceof Element)) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    if (parseFloat(cs.opacity) === 0) return false;
    return true;
  }

  function nameFor(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const ids = labelledBy.split(/\\s+/).map(id => document.getElementById(id)).filter(Boolean);
      const t = ids.map(n => n.innerText || n.textContent || '').join(' ').trim();
      if (t) return t;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const id = el.id;
      if (id) {
        const label = document.querySelector('label[for="' + CSS.escape(id) + '"]');
        if (label) {
          const t = (label.innerText || label.textContent || '').trim();
          if (t) return t;
        }
      }
      const placeholder = el.getAttribute('placeholder');
      if (placeholder) return placeholder.trim();
      const name = el.getAttribute('name');
      if (name) return name.trim();
    }
    if (el.tagName === 'A' || el.tagName === 'BUTTON') {
      const t = (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ');
      if (t) return t.slice(0, 100);
      const title = el.getAttribute('title');
      if (title) return title.trim();
    }
    const t = (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ');
    return t.slice(0, 100);
  }

  function roleFor(el) {
    const r = el.getAttribute('role');
    if (r) return r;
    switch (el.tagName) {
      case 'A': return 'link';
      case 'BUTTON': return 'button';
      case 'TEXTAREA': return 'textbox';
      case 'SELECT': return 'combobox';
      case 'INPUT': {
        const t = (el.getAttribute('type') || 'text').toLowerCase();
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'submit' || t === 'button') return 'button';
        if (t === 'search') return 'searchbox';
        return 'textbox';
      }
      default: return el.tagName.toLowerCase();
    }
  }

  function valueFor(el) {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const v = el.value;
      if (v) return String(v).slice(0, 80);
    }
    if (el.getAttribute('aria-checked')) return el.getAttribute('aria-checked');
    if (el.getAttribute('aria-expanded')) return 'expanded=' + el.getAttribute('aria-expanded');
    return undefined;
  }

  function isInTablist(el) {
    let p = el.parentElement;
    while (p) {
      if (p.getAttribute && p.getAttribute('role') === 'tablist') return true;
      p = p.parentElement;
    }
    return false;
  }

  function kindFor(el, role) {
    if (role === 'tab' || isInTablist(el)) return 'tab';
    if (role === 'textbox' || role === 'combobox' || role === 'checkbox' || role === 'radio' || role === 'searchbox' || role === 'switch' || role === 'slider') return 'form-field';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return 'form-field';
    if (role === 'button' || el.tagName === 'BUTTON') return 'button';
    if (role === 'link' || el.tagName === 'A') return 'link';
    return 'other';
  }

  const entries = [];
  let i = 0;
  for (const el of candidates) {
    if (!visible(el)) continue;
    i++;
    const ref = 'e' + i;
    el.setAttribute('${REF_ATTR}', ref);
    const role = roleFor(el);
    const kind = kindFor(el, role);
    const ariaSelected = el.getAttribute('aria-selected');
    const required = el.hasAttribute('required') || el.getAttribute('aria-required') === 'true';
    let inputType;
    if (el.tagName === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t !== 'text') inputType = t;
    }
    entries.push({
      ref,
      role,
      name: nameFor(el) || '',
      value: valueFor(el),
      tag: el.tagName.toLowerCase(),
      kind,
      selected: kind === 'tab' ? ariaSelected === 'true' : undefined,
      required: kind === 'form-field' ? required : undefined,
      inputType,
    });
  }

  const text = (document.body && document.body.innerText) || '';
  return {
    url: location.href,
    title: document.title,
    entries,
    text: text.replace(/\\s+\\n/g, '\\n').replace(/\\n\\s+/g, '\\n').slice(0, 8000),
  };
})()
`;

export async function takeSnapshot(page: Page): Promise<PageSnapshot> {
  const raw = await page.evaluate<{
    url: string;
    title: string;
    entries: SnapshotEntry[];
    text: string;
  }>(SCRIPT);
  return {
    url: raw.url,
    title: raw.title,
    entries: raw.entries,
    text: raw.text,
    textPreview: raw.text.slice(0, 600),
  };
}

export function locatorForRef(page: Page, ref: string): Locator {
  return page.locator(`[${REF_ATTR}="${ref}"]`);
}

export function formatSnapshotForModel(s: PageSnapshot): string {
  const lines: string[] = [];
  lines.push(`# Page snapshot`);
  lines.push(`URL:   ${s.url}`);
  lines.push(`Title: ${s.title}`);
  lines.push(``);
  lines.push(`## Interactive elements (${s.entries.length})`);
  for (const e of s.entries) {
    const value = e.value ? ` value="${e.value}"` : '';
    const name = e.name ? ` "${e.name.replace(/"/g, "'")}"` : '';
    const inputType = e.inputType ? ` [input-type=${e.inputType}]` : '';
    const required = e.required ? ' *required' : '';
    // Annotate native <select> elements explicitly so the agent knows to
    // use `select_option`, not `click_text`. Custom dropdown widgets (div
    // role=combobox) still show as just role=combobox without the <select> tag.
    const tagHint = e.tag === 'select' ? ' <native-select>' : '';
    lines.push(`[${e.ref}] ${e.role}${inputType}${tagHint}${name}${value}${required}`);
  }
  lines.push(``);
  lines.push(`## Visible text (truncated to 8000 chars)`);
  lines.push(s.text);
  return lines.join('\n');
}

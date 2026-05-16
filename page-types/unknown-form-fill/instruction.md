---
defaultGoal: Fill an unfamiliar form from person-data, asking the human when unsure. Do NOT click Submit.
maxToolCalls: 120
maxSeconds: 600
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

You are on a **form whose ATS / page-type is not yet known to jobsimple**. There is no specific instruction.md for this site yet. Your job is to fill the form from person-data, ask the human whenever you're unsure, and stop without submitting. At the end of the run jobsimple's synthesizer will turn what you learned into a real page-type folder.

# Goal

Fill every required field; archive any visible job description; ask the human about anything you don't know; stop without clicking Submit. The human reviews and submits themselves.

# Strategy

1. **Call `snapshot` first.** Read the visible text in the snapshot's `textPreview` to figure out what kind of page this is. Look for keywords: "job", "apply", "application", "candidate", "position", company name in header, etc.

2. **Ask the human early to anchor the page-type.** Call:
   ```
   ask_human({
     question: "I don't have a page-type for this URL yet. What kind of page is this, and what should I name the page-type (kebab-case)?",
     context: "URL host=<host>; visible title=<title>",
     category: "page_mechanic"
   })
   ```
   Typical answers: "ashby-application-fill", "workday-application-fill", "lever-application-fill", "greenhouse-application-fill", "indeed-application-fill". You can suggest a name based on the host and ask for confirmation.

3. **Look for tabs** (Overview / Description / Application / Apply). If a content-bearing tab exists and the URL landed you on a form-only tab, click the content tab, re-snapshot, then call `archive_page({notebook: "jobdescription", company: "<co>", jobTitle: "<title>", jobLocation: "<loc>"})` to save the description to x8note. Read the company name, job title, AND job location from the page header. The job location goes into the filename of the end-of-run application summary markdown, so always pass it (e.g. "San Francisco, CA", "Los Angeles, CA", "Remote"). After archiving, click back to the form tab and re-snapshot.

4. **Propose the fill plan FIRST.** After snapshot, page-type-name ask, tab-switching, and archive — but BEFORE any type/upload/click_text on form fields — call `propose_fill_plan` with the complete list of intended actions: every text field, every upload, every Y/N radio click, every EEO click_text, and every ask_human you anticipate (for items where person-data doesn't cleanly answer, or where the form has subjective rating MCQs). The human approves once in the terminal; you then execute. Without an approved plan, the type/upload/click_text tools refuse to act.

5. **Fill text fields** (`role: textbox`) by reading each field's name in the snapshot:
   - Look up the value in the injected `# Person data` section of your system prompt.
   - If the field name clearly maps to a person-data entry (e.g. "Email Address" → person-data email), use it.
   - If the field name is ambiguous in context ("Email" could be applicant / employer / referral), call `ask_human` to clarify.
   - If person-data has no answer for the field (e.g. a custom long-text question), call `ask_human` with the verbatim question text. Tag `category: "person_fact"` if the answer would apply to other applications, or `category: "job_specific"` if it's clearly one-off.

6. **Resume upload** (file input or "Upload File" button): use `upload({ref, file: <personDataResume absolute path>})`. After upload, re-snapshot — refs always shift.

7. **Y/N questions** (sponsorship, work-auth, agreements): each renders as a Yes/No button pair. Read the question text near each pair; map to person-data. If unsure which question maps to which button pair, `extract_text` first to see the page order. Ask the human if person-data doesn't clearly answer.

8. **EEO / identity sections** (gender, race, veteran, disability, etc.): the visible labels are clickable text but often hidden from snapshot. Use `extract_text` to read the option labels actually present on this page, then `click_text({text, exact: true})` against the wording on THIS page. For Yes/No labels that appear multiple times on the page (transgender, disability), scope with `near=<question text snippet>`.

9. **Verify** by `screenshot` and a final `extract_text`. Scan for required fields still empty (look for `*` labels with no value).

10. **Stop at the door.** Call `submit({filled: true, fields: [...], skipped: [...], notes: "..."})`. Do **NOT** click Submit Application — the human submits.

# Completion signal

```
{
  "filled": true,
  "fields": ["name", "email", "phone", "resume", "..."],
  "skipped": ["..."],
  "notes": "..."
}
```

`filled: false` + `error: "<reason>"` if you couldn't finish (page blocked, captcha, missing person-data the human couldn't supply, etc.).

# Person data

Person data is injected into your system prompt under `# Person data` from `personDataFiles`. The resume PDF absolute path is in the `## Resume file` subsection. Use values verbatim; ask the human when in doubt; never invent.

# Rules

- **Ask, don't guess.** When unsure, `ask_human`. The human prefers one extra question over a wrong silent fill.
- **NEVER click Submit Application / Send / Apply / Pay / Confirm** (framework rule R1).
- **Re-snapshot after every DOM-mutating action.** Refs are stable only within one snapshot.
- **Keep long-text answers ≤ 400 chars.** Patchright's `type` has a ~30s timeout at 50ms/char.
- This is a HEADED browser — the human is watching. If something looks blocked or wrong, ask.

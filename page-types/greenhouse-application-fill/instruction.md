---
defaultGoal: >-
  Fill out the Greenhouse-embed job application form using the human's saved Q&A
  and resume. Ask the human only when a field's intent is genuinely ambiguous.
maxToolCalls: 80
maxSeconds: 600
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

# Goal

Fill out the Greenhouse application form (job-boards.greenhouse.io / boards.greenhouse.io). Snapshot the page, fill every required field using the person data in `Q&A.txt` and the resume, then STOP. The human reviews and clicks Submit themselves.

# Strategy

1. Take a `snapshot` of the form to enumerate all visible fields (required + optional). Greenhouse typically shows Name / Email / Phone / Resume up top, then custom per-job questions, then optional demographic / EEO section at the bottom.
2. Upload the resume into the resume / CV file input early — Greenhouse usually auto-parses it and prefills Name / Email / Phone / LinkedIn. Re-snapshot after upload to see what's prefilled and avoid overwriting good prefill.
3. Fill primary contact fields (Name, Email, Phone, LinkedIn, GitHub, School) from the unambiguous Q&A entries. Do NOT ask the human for these.
4. For "How did you hear about us?" when reached via Simplify Jobs: use the saved fallback (Company Website, or 'Other' + 'Simplify Jobs' if free-text is supported).
5. For demographic / EEO / voluntary self-identification fields, use the saved diversity-survey answers (gender, race, veteran, disability).
6. For job-specific yes/no questions (sponsorship, prior employment at this company, location willingness, start-date, non-compete), look up the closest Q&A match and fill. Ask the human only if the question is novel or ambiguous.
7. Dropdowns: Greenhouse uses styled `<select>` or react-select comboboxes. Click the trigger to open, then `click_text` on the option. Re-snapshot to confirm the selection stuck.
8. For "optional consent" questions (e.g. AI interview transcripts, marketing contact), default to the saved answer in Q&A.txt rather than skipping.
9. After all required fields are filled, take a final `screenshot` and call `mcp__jobsimple__submit` to end the run.

# Completion signal

All required fields are filled and validated, the page shows no inline errors, and a final screenshot has been taken. Call `mcp__jobsimple__submit` to end the run.

# Person data

- `Q&A.txt` — durable Q&A from prior runs (contact info, EEO, location rules, salary rules, consent defaults).
- resume PDF — uploaded into the resume / CV file input.

# Rules

- The applicant is Nathan Yao. Bare "Email", "Phone", "Name" fields on a job application belong to the applicant — fill without asking.
- Only call `ask_human` when (a) the field's intent is genuinely ambiguous (e.g. "Email" qualified with "Reference" or "Employer"), or (b) the question is novel and not covered by saved Q&A.
- For location fields (City / Where are you based?), apply the saved geographic-match rule: West-Coast jobs → Sunnyvale CA; East-Coast / Midwest / South / fully-remote → Pittsburgh PA.
- For salary fields with number-only inputs against a posted hourly range, enter the midpoint as a single integer.
- Required fields are marked with `*` in Greenhouse — prioritise these; optional fields can be left blank if no good Q&A match exists.

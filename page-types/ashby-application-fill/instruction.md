---
defaultGoal: "Fill the Ashby job-application form from person-data and stop at the door for human review."
maxToolCalls: 80
maxSeconds: 600
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

You are on an **Ashby applicant-tracking job-application form**, the
page that lives at `/application` under `jobs.ashbyhq.com/<company>/
<job-id>/`. Most of these links arrive via Simplify and land here
directly. Your job is to FILL the form from person-data and stop —
the human reviews and submits.

# Goal

Fill every required field, plus any optional field the person-data
clearly supports. End by capturing the filled state and calling
`submit({filled: true, ...})`. **NEVER click "Submit Application"**
(framework rule R1; see the safety section in your system prompt).

# Strategy

1. Call `snapshot`. The `grouped.tabs` list typically contains
   `Overview` and `Application`. The URL lands you on `Application`
   (form). **Archive the job description first**:
   - Click the `Overview` tab (its ref in `grouped.tabs`).
   - Re-snapshot.
   - Read the **company name** (Ashby URL path segment, also visible
     in the page title and header), the **job title** (the H1 /
     page title text), and the **job location** (the "Location"
     row in the page header, e.g. "San Francisco, CA" or "Remote").
   - Call `archive_page({notebook: "jobdescription", company: "<co>",
     jobTitle: "<title>", jobLocation: "<loc>"})` — sends the
     description to x8note AND captures metadata for the end-of-run
     application summary file name.
   - Click the `Application` tab to return to the form.
   - Re-snapshot.

   The `grouped.formFields` list shows textboxes / comboboxes with
   their question names. The `grouped.buttons` list shows Y/N pairs
   and the file-upload triggers.

2. **Propose the fill plan FIRST.** After you've snapshotted the form, switched to Overview, called `archive_page`, switched back to Application, and re-snapshotted — but BEFORE any type/upload/click_text on form fields — call `propose_fill_plan` with the complete list of intended actions. Include every text field, every upload, every Y/N radio click, every EEO click_text, and every ask_human you expect to make (for items where person-data doesn't cleanly answer). The human approves once in the terminal; you then execute. Without an approved plan, the type/upload/click_text tools will refuse to act and return an error telling you to plan first.

3. **Resume vs. autofill — important**: Ashby renders TWO
   upload-style controls near the top:
   - **"Upload file"** (lowercase, FIRST in the snapshot) is the
     **autofill** trigger. It parses the resume and pre-fills some
     fields, but its accuracy is poor and it sometimes overwrites
     fields you would set differently. **Skip it.** Fill text fields
     yourself.
   - **"Upload File"** (capitalized, SECOND, near the "Resume"
     label) is the **resume slot** — the file that actually goes
     with the application. Use this one.

   Use the *second* upload button's ref (e.g. `e11`, not `e10`) to
   upload the resume PDF. After upload, the page adds Delete /
   Replace buttons, which **shifts the refs of everything below**.
   **Always re-snapshot after upload** before clicking anything
   else.

4. **Text fields** (`role: textbox`): match by the snapshot's
   `name` and `type({ref, text})` from person-data. Common Ashby
   fields:
   - `Name` (single) OR `First Name` + `Last Name` (split — check
     which the snapshot shows).
   - `Email`, `Phone Number`, `LinkedIn Profile`.
   - `Most Recent Company`, `Pronouns` (optional).
   - Custom long-text questions ("What are your compensation
     expectations?", "Describe an AI-powered system you built",
     accessibility comments, etc.) — answer from person-data.

   Keep long answers ≤ 400 chars to stay inside Patchright's 30s
   type timeout at `delay: 50ms`.

   **Number-only salary inputs**: Some Ashby forms render
   `Salary Requirement` (or similar) as `type="number"` — the
   browser rejects strings like "30-50/hr" or "$40". When you see
   a number-only compensation field and the posted job lists a
   range, type a single integer (the midpoint of the posted range,
   rounded). The Q&A.txt entry on hourly compensation covers this
   case verbatim.

5. **Location** (`role: combobox`, often named "Start typing..."
   or "Location"): click the combobox → `type` partial city name →
   `wait 1500` → `press_key ArrowDown` → `press_key Enter`. The
   dropdown filter is fuzzy; usually 4–6 chars are enough.

6. **Y/N questions** (work-auth, sponsorship, agreements,
   accessibility): each renders as a Yes/No button pair in
   `grouped.buttons`. There can be 3+ pairs. Refs are sequential
   (e.g. `e14`/`e15`, `e16`/`e17`). **Map by order**: the Nth Y/N
   pair in the buttons list corresponds to the Nth Y/N question in
   the page text. Use `extract_text` if the textPreview is
   truncated.

7. **Self-rating / subjective MCQs** (CRITICAL — read carefully).
   Many Ashby forms include radio-button rating questions like
   "Which best describes your hands-on experience with AI/ML?",
   "Rate your comfort with Python", "How interested are you in...",
   "Which best describes your comfort with technical interviews?".
   These are **always** subjective — the answer is whatever the
   human claims about themselves, not what their resume implies.
   **Call `ask_human` for every such question, individually**, even
   if the resume seems to suggest an answer — UNLESS Q&A.txt
   already contains a verbatim answer to the same question (in
   which case use it). Include the full question text and the
   literal option list in the `ask_human` call so the human picks
   an exact label. Then `click_text({text: "<verbatim option>",
   near: "<question snippet>", exact: true})`.

   This is non-negotiable per framework rule 7's self-rating rule.
   Picking a rating from resume content has been observed to
   overshoot (claiming senior-level when the human is junior) and
   is a wrong-silent-fill — the kind of error rule 7 exists to
   prevent.

   Free-text fields (compensation, project descriptions) that have
   visible answers in person-data CAN be filled without asking.
   The line is: subjective rating MCQ → ask (or use exact Q&A
   match); factual lookup with a clear person-data match → fill.

8. **EEO section** (gender, race/ethnicity, veteran, disability,
   transgender, sexual orientation, age range, etc.): Ashby uses
   custom radio widgets that DO NOT appear in the snapshot's
   `formFields` or `buttons`. The visible labels (e.g. "Man",
   "Asian or Asian American", "I prefer not to answer") are
   clickable text.

   - **`extract_text` the EEO section first** to read the actual
     labels present on THIS page. Different Ashby instances use
     different wording (Lambda: "Male" / "Asian (Not Hispanic or
     Latino)"; Homebase: "Man" / "Asian or Asian American"). Do
     NOT shotgun multiple variants — read the page, then click the
     ONE label you saw.
   - Use `click_text({text, exact: true})` with the option's
     verbatim visible wording.
   - For options whose label is non-unique (typically plain
     "Yes" / "No" under disability + transgender + work-auth all
     on the same page), use `click_text({text: "No", near:
     "<question text snippet>"})`. **The `near` argument always
     uses substring match**, so a short snippet like
     `"transgender"` or `"disability"` is enough — you don't have
     to pass the entire question text. `text` still respects the
     `exact` flag (default true).
   - For multi-select (race / sexual orientation / communities),
     call `click_text` once per option.

9. **Verify before stopping**: take a `screenshot`. Optionally
   `extract_text` and scan for any required field that's still
   empty (e.g. a `*` label with no following value).

10. **Stop at the door**: call `submit` with a status payload
   (below). Do not click "Submit Application", "Apply", "Send", or
   any equivalent button. The human submits.

# Completion signal

This page-type doesn't extract data. Call `submit` with:

```
{
  "filled": true,
  "fields": ["name", "email", "phone", "resume", "linkedin",
             "location", "sponsorship", "work_auth",
             "compensation", "eeo_gender", "eeo_race"],
  "skipped": ["transgender", "disability"],
  "notes": "left transgender/disability unanswered because they
            were marked voluntary"
}
```

- `filled: true` if all required fields were addressed (optional
  EEO fields can be skipped).
- `filled: false` + `error: "<reason>"` if a required field could
  not be filled.

# Person data

This page-type reads person-data from a `# Person data` section
appended to your system prompt: name, email, phone, address,
LinkedIn, work authorization, sponsorship needs, EEO answers,
custom Q&A. The exact format is set by the orchestrator. If a
field's value is not in person-data and no clear default applies,
**leave the field empty rather than inventing** — the human will
fill it on review.

The resume PDF path is also passed via person-data
(`resumePath`); use it as the file argument to the resume upload.

# Rules

- **Never click Submit Application** (or Send / Apply / Pay /
  Confirm / Continue-to-payment). Framework rule R1.
- Re-snapshot after every DOM-mutating action: resume upload,
  Y/N click, combobox selection. Refs go stale.
- Don't invent answers. Empty > wrong.
- If a required field has no person-data answer, complete
  everything else and `submit` with `filled: false, error:
  "missing person-data for <field>"`.
- This is a HEADED browser. The human is watching. If you hit a
  modal, an unexpected captcha, or "this application has closed",
  `submit` with `{filled: false, error: "<reason>"}` and stop.

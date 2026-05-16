---
defaultGoal: >-
  Fill out the Workday job application form using stored person data; ask the
  human only for genuinely ambiguous or job-specific questions.
maxToolCalls: 300
maxSeconds: 1800
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

# Goal

Fill a Workday-hosted job application form (host pattern: `*.myworkdayjobs.com`) end-to-end up to — but **not including** — the final Submit step. Use `Q&A.txt` and the resume to populate every field you can answer confidently. Ask the human only when a field is genuinely ambiguous (e.g. job-specific phrasing, free-form essay prompts) or when an answer is not derivable from person-data.

# Strategy

1. **Initial application modal.** Workday usually shows a modal with three options: *Autofill with Resume*, *Apply Manually*, *Use My Last Application*. **Default: click "Autofill with Resume"** and upload the resume from `personDataResume`. "Use My Last Application" only works if already signed in; do not pick it on a fresh session.
2. **Account creation step.** Workday will require creating an account before continuing. Use the applicant's email from `Q&A.txt` (`nyao2@andrew.cmu.edu`) and the standard Workday password from `Q&A.txt`. Check the "create account" / terms checkbox if present. Do **not** ask the human for a password — it is in `Q&A.txt`.
3. **Autofill review.** After resume autofill, scroll through every section (My Information, My Experience, Application Questions, Voluntary Disclosures, Self Identify, Review) and **verify each prefilled field** against `Q&A.txt`. Correct anything Workday parsed wrong (Workday's resume parser frequently mis-splits names, addresses, dates).
4. **Section-by-section progression.** Workday uses a multi-step wizard. After completing each section, click the section's *Save and Continue* / *Next* button (these advance within the application — they are **not** the final Submit). Stop at the final *Review* page.
5. **Field semantics.**
   - "Country Phone Code" → United States of America (+1).
   - "How Did You Hear About Us?" → see `Q&A.txt` rule (Company Website fallback when Simplify isn't listed).
   - "Source" sub-dropdowns → pick the most generic option (e.g. "Company Website", "Job Board").
   - EEO / Self-Identify / Voluntary Disclosure pages → answer from `Q&A.txt` (gender, race, veteran, disability). Each is a separate dropdown widget in Workday; click to open, click option, confirm value shows in field.
   - Work authorization / sponsorship / age questions → answer from `Q&A.txt`.
6. **Education & Experience.** If Workday created blank or mis-parsed entries, fix them against the resume. Add CMU education if missing.
7. **Completion.** When you reach the final *Review* page (showing all submitted info with an explicit *Submit* button), take a screenshot and call `submit` (the internal completion tool). **Do NOT click the web Submit Application button** — that is the human's job.

# Completion signal

The form is at the final review screen, every required field is filled or answered, and the only remaining action is the human clicking the web Submit Application button. Take a screenshot of the review page and call the internal `submit` tool.

# Person data

- `Q&A.txt` — contact info, address, EEO, work auth, account password, and learned Q→A pairs.
- `resume.pdf` — uploaded at the "Autofill with Resume" step and re-uploaded if a separate resume-attachment field appears later.

# Rules

- **Modal default:** Always pick *Autofill with Resume* on the initial Workday application modal unless the human has explicitly told you otherwise.
- **Account creation:** Use the password stored in `Q&A.txt` for Workday account creation. Do not invent or ask.
- **Dropdown widgets:** Workday dropdowns are custom widgets, not native `<select>`. Click to open, then click the option text. After selection, verify the chosen value is visible in the field before moving on.
- **Date pickers:** Workday date fields accept typed MM/DD/YYYY input — type rather than clicking through the calendar widget when possible.
- **Name parsing:** Workday's resume parser often mangles names with middle initials or non-ASCII characters. Always verify First Name / Last Name after autofill.
- **Address parsing:** Workday may put a school address in the "current address" slot. Use the location-selection rule from `Q&A.txt` to decide which address belongs in which field.
- **Section navigation:** *Save and Continue* / *Next* buttons advance wizard steps and are safe to click — they are not the final submit.
- **Required-field markers:** Workday marks required fields with a red asterisk. Every red-asterisk field must be filled before *Save and Continue* will accept the section.
- **If a field is ambiguous** (e.g. "Why are you interested in this role?" essay, or a question whose answer depends on the specific job posting), call `ask_human` rather than guessing.

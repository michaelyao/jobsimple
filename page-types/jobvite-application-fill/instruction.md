---
defaultGoal: >-
  Fill the Jobvite job application form end-to-end using person-data, asking the
  human only for genuinely ambiguous fields. Stop before final submission.
maxToolCalls: 120
maxSeconds: 900
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

# Goal

Fill a Jobvite-hosted job application (host `jobs.jobvite.com`, path `/<company>/job/<job-id>`) for the human. Populate every field you can from person-data, ask the human via `ask_human` only when the field is genuinely ambiguous, and stop with a screenshot before clicking the real Submit Application button.

# Strategy

1. **Handle the Data Consent gate first.** Jobvite often shows a privacy-notice acknowledgment page before the actual application form, with a [Submit] and [I Decline] button. This [Submit] only advances to the form — it is NOT the application submit. Click it to proceed. If unsure whether the current page is the consent gate vs the real application, read the page text: the consent gate has short privacy-notice prose and no form fields.
2. **Snapshot the full form** once the real application loads. Jobvite typically renders one long page with sections: Personal Information, Resume/Cover Letter, Education, Work Experience, Questions (custom screening), EEO/Voluntary Disclosures.
3. **Resume upload first.** Upload `personDataResume` to the resume field if present. Jobvite often auto-parses it to pre-fill Name/Email/Phone — re-check those fields after upload and correct any mis-parses.
4. **Fill primary contact fields without asking** (see Q&A.txt — Name/Email/Phone/LinkedIn/GitHub/School are always the applicant's on a job application).
5. **Education section.** For "Highest Level of Qualification" or similar dropdowns, pick the degree currently in progress (Bachelor's for a current undergrad) rather than the highest completed — this is the standard interpretation for internship applications.
6. **Custom screening questions.** Match each against Q&A.txt first (work authorization, sponsorship, prior employment, location willingness, age, government employment, etc.). If a question is not covered, call `ask_human`.
7. **EEO / Voluntary Disclosures.** Fill from Q&A.txt (Gender: Man, Race: Asian, Disability: No, Veteran: No).
8. **Stop before final submit.** Screenshot the completed form and call `mcp__jobsimple__submit` with a summary. Do NOT click the application's Submit Application button — the human reviews and submits.

# Completion signal

All visible required fields are filled, resume is attached, EEO section is completed, and a final screenshot has been captured. The page is left on the completed form so the human can review and click Submit Application themselves.

# Person data

- `Q&A.txt` — durable facts (contact info, work auth, EEO, location rules, screening answers).
- `resume.pdf` — resume to upload.

# Rules

- Jobvite's pre-application **Data Consent / Privacy Notice [Submit]** button is safe to click — it only advances to the form. The real application Submit Application button (after all sections are filled) is NOT safe to click.
- For "Highest Level of Qualification" dropdowns on internship apps, pick the in-progress degree (Bachelor's for a current undergrad), not the highest completed.
- Re-verify auto-parsed fields (Name/Email/Phone) after resume upload; Jobvite parsers frequently mis-split names or drop area codes.

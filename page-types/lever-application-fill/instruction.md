---
defaultGoal: >-
  Fill the Lever job application form using person-data, ask the human only for
  genuinely ambiguous fields, then stop without submitting.
maxToolCalls: 60
maxSeconds: 600
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

# Lever application fill

## Goal
Fill every required field on a Lever ATS application form (`jobs.lever.co/<company>/<job-id>/apply`) from person-data, screenshot the filled state, and stop. The human reviews and clicks the real Submit Application button.

## Strategy
1. `snapshot` the page. Lever forms are a single page with sections: basic info (name / email / phone / LinkedIn / GitHub / portfolio), resume upload, additional URLs, current location/city, and a company-specific custom-questions block (often titled "INTERNSHIP QUESTIONS" or "Additional Information").
2. Fill standard applicant contact fields from `person-data/Q&A.txt` without asking the human (Name, First/Last, Email, Phone, LinkedIn, GitHub, School).
3. Upload the resume PDF (`person-data/resume.pdf`) into the resume field.
4. For each custom question, look up `person-data/Q&A.txt` first. Only call `ask_human` when the question is genuinely ambiguous, job-specific, or has no precedent.
5. If a transcript is required, upload `person-data/unofficial_academic_record.pdf`.
6. For Export Control & Compliance free-text asking for countries of citizenship / permanent residency and when status was obtained, answer "United States - citizen by birth" (per Q&A.txt; US citizen by birth).
7. For "How did you hear about us?" radios with no "Other" or "Company Website" option, pick the "<Company> Careers Page" option — that is the closest equivalent to the Q&A.txt default of "Company Website".
8. After every required field is filled, take a `screenshot` of the filled form and call `mcp__jobsimple__submit` (the MCP completion tool). Do NOT click the web Submit Application button.

## Completion signal
All required fields populated, file uploads completed, screenshot captured, `submit` (MCP) called. The web Submit Application button is left for the human.

## Person data
- `person-data/Q&A.txt` — durable Q&A facts (citizenship, EEO, contact, location rules, account passwords).
- `person-data/resume.pdf` — resume upload.
- `person-data/unofficial_academic_record.pdf` — transcript upload when required.

## Rules
- Lever's "How did you hear about us?" radio is usually company-specific (e.g. "<Company> Careers Page", "LinkedIn", "Indeed/Glassdoor", "Employee Referral", "Recruiter Outreach", "Social Media"). When the Q&A default ("Company Website") is not present and there is no "Other", pick "<Company> Careers Page" — the careers page IS the company website's hiring section.
- Export Control & Compliance citizenship/PR free-text → "United States - citizen by birth" for US citizens.
- Transcript uploads → `person-data/unofficial_academic_record.pdf`. Do not substitute the resume PDF.
- Never ask the human about applicant-side contact fields (Name, Email, Phone, LinkedIn, GitHub, School) — fill them from Q&A.txt. Only ask if the label has a qualifier indicating it belongs to someone else (e.g. "Referrer email", "Emergency contact phone").
- Use the location-selection rule from Q&A.txt: West-Coast jobs → "Sunnyvale, CA"; East-Coast / Midwest / South / fully-remote → "Pittsburgh, PA".

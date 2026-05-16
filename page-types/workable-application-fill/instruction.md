---
defaultGoal: >-
  Fill out the Workable job application form using the applicant's person data;
  stop before clicking the form's Submit button so the human can review.
maxToolCalls: 80
maxSeconds: 600
archive: false
personDataFiles:
  - profile.json
  - Q&A.txt
personDataResume: 2026 Nathan Yao's Resume - IS.pdf
---

# Workable application fill

## Goal
Fill out a Workable job application (apply.workable.com/<company>/j/<jobId>/apply) using the applicant's person data, then take a final screenshot and stop. The human will click Submit Application themselves.

## Strategy
1. `snapshot` the page to enumerate every form field, including the resume upload widget and any custom screening questions at the bottom.
2. Upload the resume to Workable's prominent "Attach resume" / drag-and-drop widget near the top of the form via the `upload` tool. Workable often auto-parses the resume and pre-fills name/email/phone/education — re-check those fields after upload and correct any wrong auto-fills from Q&A.txt.
3. Fill the primary contact block (Name / First Name / Last Name / Email / Phone / LinkedIn / GitHub / Address / City / School) directly from Q&A.txt without asking — these are unambiguously the applicant's per the Q&A.txt note on primary contact fields.
4. For "Current location" / "City" fields, apply the location-selection rule from Q&A.txt based on the job's posted location (West Coast → Sunnyvale, CA; East Coast/Midwest/South/Remote → Pittsburgh, PA).
5. Work through each custom screening question. For questions Q&A.txt already answers (work authorization, sponsorship, age, EEO, government employment, non-compete, etc.), use the stored answer. For anything novel, call `ask_human`.
6. EEO / diversity questions at the bottom: fill from Q&A.txt (Gender: Man/Male, Race: Asian, Disability: No, Veteran: No).
7. Cover letter field on Workable is labelled "Cover letter" and is optional. Treat it as a per-job decision and `ask_human` whether to skip, draft a brief tailored paragraph, or let the human write it themselves in the browser.
8. After every required field is filled and the resume is uploaded, take a final `screenshot` for human review and call the MCP `submit` completion tool. Do NOT click the page's Submit Application button.

## Completion signal
- All required (`*`) fields are filled.
- Resume file is attached (Workable shows the filename next to the upload widget).
- Cover letter is handled per the human's choice.
- EEO section is complete.
- A final screenshot has been taken showing the completed form.

## Person data
- `Q&A.txt` — contact info, work authorization, sponsorship, EEO answers, location-selection rule, education, primary-contact-field rules.
- `resume.pdf` — resume to upload.

## Rules
- Workable's resume upload often auto-fills contact fields; verify against Q&A.txt and overwrite any mismatches.
- Cover letter on Workable is always optional — ask the human per job (skip / draft brief / write themselves).
- Workable uses standard `<input>` / `<select>` / `<textarea>` elements; use `type` and `click` as normal. Dropdowns are native `<select>` in most cases.
- The job's office location (shown near the top of the application) may differ from the applicant's residence — apply the Q&A.txt location-selection rule rather than blindly echoing the applicant's address.
- Bare "Email" / "Phone" / "Name" on the form is the applicant's; only ask if a qualifier (Employer / Reference / Emergency contact / Referrer) indicates otherwise.

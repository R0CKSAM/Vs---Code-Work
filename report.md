# Medico public deployment audit

**Target** https://hms-medico-77w5.vercel.app/  
**Review date** 9 December 2026 IST

## Priority findings

| Priority | Finding | Evidence and impact | Recommended fix |
| --- | --- | --- | --- |
| High if connected to real data | A fresh visitor enters a workspace labelled Admin | A clean Chrome session showed “Student Workspace”, “Admin”, and “Student Lab” without a sign-in prompt. Ordinary page navigation returned HTTP 200 for patient, billing, and medical-record requests initiated by the UI. This establishes anonymous access to those views. The sensitivity of the returned data and server-side permission enforcement remain unverified. | If this is a demo, isolate it from production and use synthetic data only. If it is a real deployment, require authentication and enforce role and workspace authorization on every protected API request. Verify with anonymous, least-privileged, and cross-workspace test accounts in staging. |
| Low | Route changes briefly show the previous view | During desktop navigation from Appointments to Patients, the URL changed to the Patients route while the title and heading still read Appointments. A later check showed the correct Patients heading. This is a transient inconsistency that can confuse a user during loading. | Show a route-specific loading state immediately, update the heading and title consistently, and prevent late responses from replacing the current route. |
| Informational | The homepage permits wildcard cross-origin reads | The HTML response included a wildcard Access-Control-Allow-Origin header. This observation covers the homepage only. | Restrict CORS where cross-origin access is unnecessary. Review protected API responses separately for CORS and cache policy. |

## Checks that passed

### Expanded hands-on review

- Navigated all ten desktop modules, including Care team, Laboratory, Pharmacy, Billing, and Notifications. All rendered their expected view at 1440 px without page-wide horizontal overflow or observed uncaught JavaScript errors during the pass.
- Opened the Add patient form, checked that its input fields had associated labels, and dismissed it with Escape. Exercised patient search with a no-match string and used Clear. No save was attempted. The no-match result and reset were not independently asserted.
- **Mobile navigation needs a keyboard-accessibility check.** At 390 px the collapsed Patients link retained a rendered bounding box at x=-232. A navigation automation attempt that relied on link visibility stalled. Opening the navigation with its toggle moved the link onscreen and allowed a normal click. Inspect whether the offscreen drawer still participates in keyboard focus or the accessibility tree when closed, and use inert or equivalent state management if it does. This pass did not establish a keyboard trap.
- **Anonymous access reaches data-bearing views.** The expanded desktop pass showed populated patient and billing lists and exposed create-action controls to the fresh-session visitor. Some visible entries were explicitly labelled synthetic or QA. No names or record values are included here. Button visibility alone does not establish that the server permits anonymous writes.

- The public homepage returned HTTP 200 and rendered in Chrome at 1440 px and 390 px. Neither viewport had page-wide horizontal overflow on the homepage.
- Overview, Appointments, Patients, Medical records, and Service status settled on the expected headings after navigation.
- The homepage response included a Content Security Policy, HSTS, a same-origin framing policy, and MIME-sniffing protection.

## Scope and limits

This was a read-only review of the public deployment using normal browser navigation and homepage response headers. No records were created, edited, deleted, or included in this report. The observed request status codes alone do not establish whether real patient data is exposed. Login, role isolation, write permissions, and end-to-end clinical and billing workflows require a separate staging review with authorized test accounts and synthetic data.

# Marketing Prompt Lab

Route: `/marketing-lab`. Six client-side framework forms generate portable AI prompts. Nine four-page PDF workbooks are served from `/marketing-lab/pdf/`, including SEO, GEO and Google Ads. Inputs are kept in page memory and are never submitted to an AI service.

## Verification

- `node scripts/test-marketing-lab.mjs`: prompt field mapping, missing-data marker, language, user text preservation, PDF signatures.
- Browser checks passed for six tools, retained answers, stale-output copy protection, text downloads, nine PDF responses, mobile width, reset, and absence of JavaScript errors.
- All 36 PDF pages were rendered and visually checked.
- The isolated Astro page compiled successfully; integration with the current production checkout still needs reconciliation.

## Production integration

The main domain is attached to Cloudflare Pages project `blogtemplate`, with no Git integration. The local production-source checkout at `D:/multiple-agentic/repos/blog` contains substantial uncommitted edits. Do not deploy an older complete checkout over that state. Reconcile the intended production source and configuration, integrate these additive files and the classroom link, then build and deploy the full confirmed source. A static preview is available on the `marketing-lab-preview` Pages branch; it is not a complete replacement for the production site.

PDF generation uses ReportLab, PyMuPDF and Arial font files; adjust the font paths in `scripts/build-marketing-pdfs.py` for non-Windows environments. PDF content is maintained in `public/marketing-lab/modules.json`.

# Financial Statement Download (Subject and Member Filters)

Date: 2026-12-25

## Goal

Allow only `super_admin` and the custom role `Admin` (case-insensitive) to download a financial/activity statement from the dashboard as PDF or CSV. Users choose a period (From–To date range or calendar year), a subject (`All`, `Savings`, `Dues`, `Expenses`, or `Payments`), and a scope (`All Members` or one specific member).

## Access control

- Backend enforcement lives in `requireSiteStatementAccess` (`backend/src/middleware/authorize.js`).
- Allowed roles: `user.role === 'super_admin'` or `String(user.role).trim().toLowerCase() === 'admin'`.
- Every other role (including Treasurer, President, General Secretary, members, and other custom roles) receives `403 ROLE_NOT_ALLOWED`.
- The route is authenticated and guarded per-route before the existing staff-only routes; existing `/api/reports` endpoints are unchanged.
- The dashboard card is rendered client-side only for the same two roles.

## API

`GET /api/reports/site-statement/export`

Query parameters:
- `year=YYYY` — calendar year in Dhaka time (UTC+6). Takes precedence when supplied.
- `from=YYYY-MM-DD` and `to=YYYY-MM-DD` — inclusive date range in Dhaka time. Both are required together.
- `format=pdf|csv` — defaults to `pdf`; any other value returns `400 UNSUPPORTED_FORMAT`.
- `subject=all|savings|dues|expenses|payments` — defaults to `all`; case-insensitive.
- `memberId=<ObjectId>` — optional; omit for all active members.

Validation errors:
- `400 MISSING_PERIOD` — neither a year nor a date range was provided.
- `400 INCOMPLETE_DATE_RANGE` — only one of `from`/`to` was provided.
- `400 INVALID_YEAR` — year is not a four-digit year in the supported range.
- `400 INVALID_DATE_RANGE` — malformed/non-existent dates or `from > to`.
- `400 UNSUPPORTED_FORMAT` — format is not `pdf` or `csv`.
- `400 INVALID_SUBJECT` — subject is not one of the supported values.
- `400 INVALID_MEMBER_ID` — member id is not a 24-character hex ObjectId.
- `404 MEMBER_NOT_FOUND` — member does not exist or is soft-deleted (member lookup uses the active scope).

Responses set `Content-Type`, `Content-Disposition`, and `Content-Length`.

### Filenames

- Default all-subject/all-members export keeps `site-statement-<from>-to-<to>.<ext>`.
- A non-default subject and/or specific member inserts those parts before the period: `site-statement[-<subject>][-<sanitized-member-code>]-<from>-to-<to>.<ext>`.
- Member code is sanitized to `[A-Za-z0-9._-]`; if the member has no code, the member id is used.

## Data and date basis

All queries exclude soft-deleted records. The `SavingsTransaction`, `SavingsDue`, and `Payment` models use the soft-delete plugin (automatic `deletedAt: null` scope); the `Expense` model does not, so the Expense query explicitly filters `deletedAt: null` with `strictQuery: false` to retain that field outside the schema.

| Section | Model | Date basis | Notes |
| --- | --- | --- | --- |
| Savings transactions | `SavingsTransaction` | `postedAt \|\| createdAt` | All active statuses listed; only `posted` counts in summary |
| Savings dues | `SavingsDue` | `dueDate` | Cancelled dues listed but excluded from billed/paid/outstanding |
| Expenses | `Expense` | `expenseDate \|\| createdAt` | Approved and pending (tier) statuses summarized separately |
| Payments | `Payment` | `paidAt \|\| createdAt` | Only `confirmed` counts in summary |

Date range boundaries are inclusive Dhaka wall-clock days (`00:00:00.000+06:00` through `23:59:59.999+06:00`).

### Subject filtering

- `subject=all` queries all four sections.
- Any other subject queries only that section and omits the other sections and their summary totals from both CSV and PDF output.
- `Net Period Position` is shown only when both `savings` and `expenses` are included and the export is not member-filtered.

### Member filtering

- A specific member filters savings transactions, dues, and payments by `member`. Every enum/table row lists member code and name for all-members exports.
- Expenses are site-wide and have no member attribution. Member-filtered exports (including `subject=expenses`) return zero expense totals and empty expense rows, with the explanatory note: `Expenses are site-wide and excluded from member-filtered statements.`
- The `Net Period Position` total is hidden for member-filtered exports.

## Summary totals

- Savings: posted credit (`deposit`, `interest`, `adjustment`) − posted debit (`withdrawal`, `fee`) = net savings; includes posted count.
- Dues: non-cancelled `totalDuePaisa` = billed; paid-status total = paid; billed − paid = outstanding.
- Expenses: approved total/count and pending-tier (`pending_treasurer`, `pending_gs`, `pending_president`) total/count.
- Payments: confirmed amount/count.
- Net period position = savings net − approved expenses (shown only when applicable).

## Output

- CSV: UTF-8 with BOM, RFC 4180 escaping, CRLF line endings, ISO `YYYY-MM-DD` Dhaka dates, decimal BDT amounts. Header lines show title, period, `Member`, and `Subject`; the summary and detail sections are limited to the selected subject. Member-filtered CSVs include the expense note.
- PDF: `pdfkit` A4 statement with existing society branding, title adapted to subject/member scope, `Member`/`Subject` scope lines, subject-aware summary boxes, only the selected tables, page breaks with repeated table headers, and a footer with generated date and page numbers on every page. Member-filtered PDFs include the expense note.

## Dashboard card

- Keeps the Date Range / Year toggle and PDF / CSV download buttons.
- Adds Subject (default `All`) and Member (default `All Members`) selectors.
- Loads all `/members` pages (`limit=100`) for the member selector and excludes soft-deleted root members from the dropdown.
- Sends `subject` and optional `memberId` to the export endpoint together with the existing period and format parameters; client filename mirrors the backend filename rules.

## Files

- `backend/src/middleware/authorize.js` — strict role guard.
- `backend/src/services/site-statement.service.js` — period/subject/member resolution, filtered queries/normalization, summary, CSV, filenames, export orchestration.
- `backend/src/services/receipt.service.js` — subject/member-aware `buildSiteStatementPdf`.
- `backend/src/controllers/report.controller.js` — `exportSiteStatement`.
- `backend/src/routes/report.routes.js` — guarded route.
- `frontend/components/dashboard/SiteStatementCard.jsx` — dashboard download card with subject/member selectors.
- `frontend/app/dashboard/page.jsx` — role-gated card insertion.
- `frontend/lib/i18n.js` — English and Bangla strings.
- `backend/tests/site-statement.test.js`, `backend/tests/receipt.test.js` — auth, validation, filtering, summary, CSV/PDF tests.

## Implementation checklist

- [x] Backend guard and route (tests first)
- [x] Statement service: validation, queries, normalization, summary, CSV
- [x] Subject and member filters, validation codes, filenames, expense note
- [x] Subject/member-aware PDF builder and multi-page footer
- [x] Controller and route wiring
- [x] Frontend card with subject/member selectors, dashboard integration, i18n
- [x] Backend tests and frontend build verification

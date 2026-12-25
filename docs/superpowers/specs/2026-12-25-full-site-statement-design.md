# Full-Site Financial Statement Download

Date: 2026-12-25

## Goal

Allow only `super_admin` and the custom role `Admin` (case-insensitive) to download a whole-site financial/activity statement from the dashboard as PDF or CSV, filtered either by a From–To date range or by a calendar year.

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

Validation errors (400):
- `MISSING_PERIOD` — neither a year nor a date range was provided.
- `INCOMPLETE_DATE_RANGE` — only one of `from`/`to` was provided.
- `INVALID_YEAR` — year is not a four-digit year in the supported range.
- `INVALID_DATE_RANGE` — malformed/non-existent dates or `from > to`.

Responses set `Content-Type`, `Content-Disposition` (`site-statement-<from>-to-<to>.<ext>`), and `Content-Length`.

## Data and date basis

All queries exclude soft-deleted records. The `SavingsTransaction`, `SavingsDue` and `Payment` models use the soft-delete plugin (automatic `deletedAt: null` scope); the `Expense` model does not, so the Expense query explicitly filters `deletedAt: null` with `strictQuery: false` to retain that field outside the schema.

| Section | Model | Date basis | Notes |
| --- | --- | --- | --- |
| Savings transactions | `SavingsTransaction` | `postedAt \|\| createdAt` | All active statuses listed; only `posted` counts in summary |
| Savings dues | `SavingsDue` | `dueDate` | Cancelled dues listed but excluded from billed/paid/outstanding |
| Expenses | `Expense` | `expenseDate \|\| createdAt` | Approved and pending (tier) statuses summarized separately |
| Payments | `Payment` | `paidAt \|\| createdAt` | Only `confirmed` counts in summary |

Date range boundaries are inclusive Dhaka wall-clock days (`00:00:00.000+06:00` through `23:59:59.999+06:00`).

## Summary totals

- Savings: posted credit (`deposit`, `interest`, `adjustment`) − posted debit (`withdrawal`, `fee`) = net savings; includes posted count.
- Dues: non-cancelled `totalDuePaisa` = billed; paid-status total = paid; billed − paid = outstanding.
- Expenses: approved total/count and pending-tier (`pending_treasurer`, `pending_gs`, `pending_president`) total/count.
- Payments: confirmed amount/count.
- Net period position = savings net − approved expenses.

## Output

- CSV: UTF-8 with BOM, RFC 4180 escaping, CRLF line endings, ISO `YYYY-MM-DD` Dhaka dates, decimal BDT amounts, summary followed by the four detail sections.
- PDF: `pdfkit` A4 statement with existing society branding, summary boxes, four tables, page breaks with repeated table headers, and a footer with generated date and page numbers on every page.

## Files

- `backend/src/middleware/authorize.js` — strict role guard.
- `backend/src/services/site-statement.service.js` — period resolution, queries/normalization, summary, CSV, export orchestration.
- `backend/src/services/receipt.service.js` — `buildSiteStatementPdf`.
- `backend/src/controllers/report.controller.js` — `exportSiteStatement`.
- `backend/src/routes/report.routes.js` — guarded route.
- `frontend/components/dashboard/SiteStatementCard.jsx` — dashboard download card.
- `frontend/app/dashboard/page.jsx` — role-gated card insertion.
- `frontend/lib/i18n.js` — English and Bangla strings.
- `backend/tests/site-statement.test.js`, `backend/tests/receipt.test.js` — auth, validation, filtering, summary, CSV/PDF tests.

## Implementation checklist

- [x] Backend guard and route (tests first)
- [x] Statement service: validation, queries, normalization, summary, CSV
- [x] PDF builder and multi-page footer
- [x] Controller and route wiring
- [x] Frontend card, dashboard integration, i18n
- [x] Backend tests and frontend build verification

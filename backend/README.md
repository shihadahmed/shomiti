# SHOMITI Backend

REST API for the Shopnonir Somobai Somitee cooperative management system. Built with Express 5 and MongoDB, it exposes authentication, member, savings, scheme, payment, expense, approval, ledger, document, report, audit, notification, and role management endpoints.

## Tech stack

- Node.js >= 20 (ES modules)
- Express 5
- MongoDB with Mongoose 9
- JWT authentication (httpOnly cookie + bearer token)
- bcryptjs password hashing
- express-validator request validation
- helmet, cors, express-rate-limit, morgan
- Cloudinary file uploads (multer memory storage)
- nodemailer (invite emails; SMTP transport)
- pdfkit (PDF reports/receipts)
- qrcode (QR codes for receipts/certificates)
- Tests: node:test, supertest, mongodb-memory-server

## Project structure

```
backend/
├── src/
│   ├── app.js                 # Express app, middleware, route mounting
│   ├── server.js              # startup, DB connect, role + data seeding
│   ├── config/
│   │   ├── env.js             # environment configuration + defaults
│   │   ├── db.js              # MongoDB connection helpers
│   │   ├── constants.js       # roles, permissions, statuses, business rules
│   │   └── cloudinary.js      # Cloudinary SDK configuration
│   ├── controllers/           # thin request handlers
│   ├── middleware/
│   │   ├── auth.js            # JWT extraction + authenticate/optionalAuthenticate
│   │   ├── authorize.js       # requireRoles / requirePermission
│   │   ├── csrf.js            # X-Requested-With enforcement
│   │   ├── rateLimit.js       # global and login limiters
│   │   ├── upload.js          # multer configuration
│   │   ├── validate.js        # express-validator result handler
│   │   └── error.js           # notFound + errorHandler
│   ├── middlewares/
│   │   └── audit.middleware.js # request/response audit logging
│   ├── models/                # Mongoose schemas (User, Role, Member, savings,
│   │                          # payments, expenses, approvals, ledger, documents,
│   │                          # audit logs, notifications, counters, reminders)
│   ├── routes/                # route definitions, mounted under /api
│   ├── services/              # business logic per domain
│   ├── scripts/               # one-off migration / backfill scripts
│   ├── utils/                 # ApiError, asyncHandler, jwt, password, money,
│   │                          # pagination, sequence, audit, attachment, download
│   ├── validators/            # express-validator rule sets
│   └── seed/                  # standalone seed script
├── public/ops/                # operations console served at the backend root
└── tests/                     # integration tests
```

## Setup

```bash
cd backend
npm install
```

Create `backend/.env` (gitignored). Minimum required values:

```env
MONGODB_URI=mongodb://127.0.0.1:27017/shomiti
JWT_SECRET=replace-with-a-long-random-secret
PORT=4000
CLIENT_ORIGIN=http://localhost:3000
```

Full configuration reference:

| Variable | Default (local) | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Enables production mode and stricter config checks |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/shomiti` | MongoDB connection string |
| `JWT_SECRET` | dev-only fallback locally | JWT signing secret (required in production) |
| `JWT_EXPIRES_IN` | `8h` | Access token lifetime |
| `COOKIE_NAME` | `sn_token` | Session cookie name |
| `PORT` | `4000` | HTTP port |
| `CLIENT_ORIGIN` | `http://localhost:3000,http://localhost:5173` | Comma-separated CORS allowlist |
| `FRONTEND_URL` | `http://localhost:3000` | Used in invite/reset links |
| `MAX_UPLOAD_BYTES` | `5242880` | Maximum upload size (5 MB) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | — | Cloudinary credentials (all file uploads) |
| `APPROVAL_THRESHOLD_TAKA` | `10000` | Amount above which approvals are required |
| `BCRYPT_ROUNDS` | `12` | Password hash cost |
| `SERVE_FRONTEND` | `true` | Serve static files from the sibling `frontend/` directory |
| `MAIL_ENABLED` | `true` | Enable outgoing email |
| `MAIL_TRANSPORT` | `smtp` | Nodemailer transport (`smtp`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | — | SMTP credentials |
| `SMTP_FROM` | `SHOMITI <no-reply@shomiti.local>` | Sender address |
| `INVITE_TOKEN_TTL_HOURS` | `24` | Password setup link lifetime |
| `CRON_SECRET` | — | Secret for the protected cron endpoint (required for scheduled runs) |
| `SEED_ADMIN_NAME` | `System Administrator` | Seeded super admin name |
| `SEED_ADMIN_EMAIL` | `admin@shomiti.local` | Seeded super admin email |
| `SEED_ADMIN_PHONE` | `01700000000` | Seeded super admin phone |
| `SEED_ADMIN_NID` | — | Seeded super admin NID (required) |
| `SEED_ADMIN_PASSWORD` | `Admin@12345` | Seeded super admin password |
| `SMS_ENABLED` | `false` | Enable SMS reminders |
| `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER_ID` | — | SMS provider credentials |
| `SMS_AUTH_HEADER`, `SMS_AUTH_PREFIX` | `Authorization`, `Bearer ` | SMS auth header config |
| `SAVINGS_REMINDERS_ENABLED` | `true` | Enable savings due reminders |
| `SAVINGS_REMINDER_LAZY_ENABLED` | `true` | Lazy reminder generation on page load |
| `SAVINGS_REMINDER_COOLDOWN_MS` | `300000` | Cooldown between reminder runs (ms) |

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start with `node --watch` (auto reload) |
| `npm start` | Start once (production) |
| `npm run seed` | Seed users, savings schemes and chart of accounts |
| `npm run migrate:create-members` | Backfill a Member profile for staff users without one |
| `npm run migrate:create-users` | Backfill a login account for members without one |
| `npm run migrate:member-codes` | Generate member codes for existing members |
| `npm run migrate:txn` | Migrate legacy transaction records |
| `npm run migrate:ids` | Migrate short numeric IDs |
| `npm run migrate:fix-roles` | Fix role permissions |
| `npm run migrate:default-savings-accounts` | Create default savings accounts |
| `npm run migrate:all-ids` | Run all ID migrations |
| `npm test` | Run integration tests (`node --test`) |

## Startup and seeding

`src/server.js` performs the following on boot:

1. Connects to MongoDB.
2. Initializes default system roles (if the role collection is empty).
3. Seeds the Super Admin bootstrap user (if `SEED_ADMIN_*` env vars are set), a linked Member profile, fixed savings schemes and the chart of accounts.
4. Starts the HTTP server.

**Other staff roles (Treasurer, General Secretary, President) are not pre-seeded.** They are assigned later by the Super Admin via the Members module UI/API (`PATCH /api/members/:id/role`).

Seeding is idempotent: existing users are never overwritten. Deleting a user and restarting the backend recreates the default account with the password from `.env`.

## API overview

Base URL: `http://localhost:4000/api`

| Prefix | Domain |
| --- | --- |
| `/auth` | Login, logout, session, password change/setup, KYC review |
| `/members` | Member registry, profiles and portal access |
| `/savings` | Savings accounts, transactions, dues, payment slips |
| `/member-savings-account` | Member savings account management |
| `/schemes` | Savings schemes and enrollments |
| `/approvals` | Pending approval requests and slip verification |
| `/expenses` | Expense requests, categories, multi-tier approval |
| `/ledger` | Chart of accounts, journal entries, adjustments |
| `/documents` | Document vault upload/download/metadata |
| `/dashboard` | Aggregated dashboard metrics |
| `/audit` | Security audit trail |
| `/roles` | Role and permission management |
| `/notifications` | In-app notifications (bell icon) |
| `/upload` | File upload endpoints |
| `/cron` | Scheduled savings-cycle runner (protected by `CRON_SECRET`) |
| `/admin/permanent` | Hard-delete operations (Super Admin) |

Operational endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health probe (DB status, uptime, mode) |
| GET | `/api/system` | System snapshot |
| GET | `/api/system/stream` | Server-sent events for live status |
| POST | `/api/system/refresh-db` | Force database health refresh |

The backend root (`/`) serves the operations console from `public/ops`.

### Authentication

```http
POST /api/auth/login
Content-Type: application/json
X-Requested-With: XMLHttpRequest

{ "identifier": "admin@shomiti.local", "password": "Admin@12345" }
```

`identifier` accepts an email or phone number. A successful response sets the `sn_token` httpOnly cookie and returns:

```json
{
  "success": true,
  "data": {
    "user": { "id": "...", "name": "...", "role": "super_admin" },
    "token": "eyJ..."
  }
}
```

Every mutating request must include the `X-Requested-With: XMLHttpRequest` header, otherwise the API responds with `CSRF_HEADER_REQUIRED`.

### KYC (Know Your Customer)

Member profiles go through a KYC lifecycle: `invited` → `pending_kyc` → `under_review` → `active` (or `rejected`). The `/auth/kyc` endpoints handle profile submission and review. KYC-blocked statuses prevent app access until cleared by an admin.

### Response shape

Success:

```json
{ "success": true, "data": { }, "meta": { "total": 0, "page": 1, "limit": 20, "pages": 0 } }
```

Error:

```json
{ "success": false, "error": { "code": "INVALID_CREDENTIALS", "message": "...", "details": [] } }
```

### Member access management

Every member owns exactly one portal login. Admin user-management endpoints (`/api/auth/users/*` other than KYC) were removed; account role and access changes go through the member record:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/members` | Rows include `user: { role, isActive, status, lastLoginAt, mustChangePassword }` |
| GET | `/api/members/:id` | Returns `{ member, user, accounts, transactions }` |
| POST | `/api/members` | Creates the member, savings account and login; new members are always `member` |
| PATCH | `/api/members/:id` | Profile updates; rejects any `role` field with `422` |
| PATCH | `/api/members/:id/role` | Super Admin only; updates the linked `User.role` |
| PATCH | `/api/members/:id/account-status` | Super Admin only; enables/disables the login and revokes sessions |
| POST | `/api/members/:id/reset-password-email` | Super Admin only; sends a setup link to the email on file |
| POST | `/api/members/:id/reset-password` | Super Admin only; returns a one-time temporary password |

Registration always provisions a login, even without an email. Email-less members sign in by phone after a Super Admin issues a temporary password. `PATCH /api/members/:id` also keeps the linked login's name, email, phone and NID in sync with the member profile.

### Roles and permissions

System roles: `super_admin`, `president`, `general_secretary`, `treasurer`, `member`.

Permissions are granular (`members.view`, `savings.configure`, `expenses.approve_tier1`, `ledger.adjust`, `roles.assign`, `reports.audit_logs`, ...) and are stored on the `Role` collection. Middleware `authenticate` validates the JWT, `requireRoles` checks role membership, and `requirePermission` checks granular permissions.

Super Admin protections:

- A `super_admin` account cannot be deleted (self-deletion is also blocked).
- The `super_admin` role cannot be deleted; all system-locked roles are protected from deletion.
- The `super_admin` role is excluded from role listings.
- The `super_admin` role cannot be assigned or removed through member endpoints, and self role/status changes are blocked.
- The last active Super Admin cannot be disabled.

### Cron (savings cycle)

Monthly dues (৳10,000, due by the 20th) and half-yearly dues are created **lazily**: opening a dashboard or dues page generates any missing current-period dues and refreshes overdue records with the configured late fee. For a guaranteed daily pass, add an external scheduler that calls the secret-protected endpoint:

```bash
# cPanel Cron Jobs — daily at 00:10 Asia/Dhaka
curl -X POST "https://your-domain.com/api/cron/run-savings-cycle" \
  -H "x-cron-secret: $CRON_SECRET"
```

- `CRON_SECRET` must be set in `backend/.env` (see `backend/.env.example`).
- `GET` is also accepted, e.g. `curl "https://your-domain.com/api/cron/run-savings-cycle?secret=..."`.
- The JSON response reports `generatedCount`, `overdueUpdatedCount` and the active `period`.
- The endpoint is idempotent: the unique `(member, savingsType, period)` index means re-runs never duplicate dues.

## Testing

```bash
npm test
```

Tests use `node:test` with `supertest` and `mongodb-memory-server`, so no external database is required for the suite.

## Troubleshooting

- **`INVALID_CREDENTIALS` for a seeded account** — the user already exists with an older password. Seeding does not overwrite passwords; delete the user and restart, or reset the password through the API.
- **CORS errors** — add the frontend origin to `CLIENT_ORIGIN` (comma-separated).
- **`CSRF_HEADER_REQUIRED`** — include `X-Requested-With: XMLHttpRequest` in the request.
- **Database connection failures** — verify `MONGODB_URI` and, for Atlas, the IP allowlist.
- **Missing `SEED_ADMIN_NID`** — the seeded super admin requires a NID; set `SEED_ADMIN_NID` in `.env` before first run.
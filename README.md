# Team Centro Backend

Production-grade modular monolith. Har business capability ka apna module hai, aur har module ke andar MVC folders hain.

Attendance punch office biometric terminals se aayegi. Machine adapters baad mein `src/adapters/terminals/` mein lagenge. Tab tak punches `punches` module ke common contract se handle honge.

## Structure

```text
backend/
├── prisma/                  Database schema, migrations, seed
├── src/
│   ├── server.js            Process entry
│   ├── app.js               Express app
│   ├── config/              Env, database, cors, logger
│   ├── common/              Shared middleware, errors, utils
│   ├── modules/             Feature modules (module-first MVC)
│   ├── adapters/terminals/  ZKTeco, eSSL, Realtime adapters (later)
│   ├── jobs/                Background jobs
│   └── routes/              API route registry
├── tests/
└── logs/
```

## Module layout

Har module isi pattern par hai:

```text
src/modules/employees/
├── controllers/     HTTP request/response
├── models/          Database access
├── views/           API response shaping
├── services/        Business rules
├── routes/          Endpoint mapping
├── validators/      Input validation
├── constants/       Module constants
└── index.js         Public module export
```

Request flow:

```text
Route → Validator → Controller → Service → Model → Database
                                         ↓
                                       View → JSON
```

## Modules

| Module | Responsibility |
|---|---|
| `auth` | Login, tokens, session |
| `companies` | Company tenants and platform-admin company management |
| `users` | System users |
| `roles` | Roles and permissions |
| `employees` | Employee directory and profiles |
| `organization` | Departments, designations, org structure |
| `documents` | Employee documents |
| `shifts` | Shifts and weekly offs |
| `devices` | Office terminal registry |
| `punches` | Immutable punch events |
| `attendance` | Daily attendance calculation |
| `corrections` | HR punch corrections and audit history |
| `leaves` | Leave types, balances, requests |
| `months` | Attendance month close, blockers, and reopen |
| `holidays` | Company holiday calendar |
| `payroll` | Salary, deductions, payslips |
| `tasks` | Tasks and projects |
| `dashboard` | Summary widgets |
| `reports` | Attendance, leave, payroll, task reports |
| `settings` | Company settings and policies |
| `notifications` | In-app notifications |
| `audit` | Audit trail |
| `realtime` | WebSocket live updates |

## Runtime stack

- `helmet` security headers
- `cors`, `hpp`, `compression`, `cookie-parser`
- `morgan` HTTP access logs + Winston file logs
- `express-rate-limit` with Redis store when Redis is available
- `ioredis` cache/session-ready client
- `multer` upload middleware for avatars, documents, and spreadsheets
- Socket.IO attached to the HTTP server
- `/health` liveness and `/ready` readiness checks
- graceful shutdown for HTTP, sockets, Redis, and database

## Database setup

1. Create PostgreSQL databases `team_centro` and `team_centro_test`.
2. Put the real credentials in `.env`:

```env
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/team_centro?schema=public
APP_DB_ROLE=team_centro_app
```

The API connects with `DATABASE_URL`, then `SET ROLE` to `APP_DB_ROLE`. That role is not a superuser, so PostgreSQL row-level security applies. Migrations and seed still use `DATABASE_URL` as the owner.

3. Apply schema and seed system roles:

```bash
npx prisma migrate dev --name init_roles
npx prisma db seed
```

## Roles APIs

Base URL: `http://localhost:4001/api/v1`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/roles` | Create role |
| GET | `/roles` | List roles |
| GET | `/roles/:id` | Get role by id |
| PATCH | `/roles/:id` | Update role |
| DELETE | `/roles/:id` | Deactivate role |

Roles routes require a Bearer access token. `ADMIN` and `HR` can read roles. Only `ADMIN` can create, update, or deactivate roles.

## Auth APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/login` | Company login sends `companyCode`, `email`, and `password`. Platform admin omits `companyCode`. Access token in JSON, refresh token in `httpOnly` cookie |
| POST | `/auth/refresh` | Rotate refresh token (read from cookie, no body) |
| POST | `/auth/logout` | End this login (its access token stops working immediately) |
| GET | `/auth/me` | Current user |
| POST | `/auth/change-password` | Change password and log out every device |

Every login is a row in `user_sessions`. Access tokens carry the session id and it is checked on every request, so logout, password changes, resets, and deactivation apply at once. Refreshing cannot extend a login beyond `SESSION_MAX_LIFETIME`.

Passwords set by an admin are temporary. They expire after `TEMPORARY_PASSWORD_EXPIRES_IN`, and until the user replaces theirs only `/auth/me`, `/auth/change-password`, `/auth/refresh`, and `/auth/logout` work.

Codes a client should handle:

| Status | `code` | Client action |
|---|---|---|
| 401 | `UNAUTHORIZED` | Call `/auth/refresh` once; if that is also 401, show login |
| 403 | `PASSWORD_CHANGE_REQUIRED` | Open the change password screen |
| 403 | `TEMPORARY_PASSWORD_EXPIRED` | Tell the user to ask an admin for a reset |
| 409 | `REFRESH_TOKEN_ROTATED` | Another tab refreshed first; retry `/auth/refresh` |

Socket.IO needs the same access token: `io(url, { auth: { token: accessToken } })`.

Company login body:

```json
{
  "companyCode": "TEAMCENTRO",
  "email": "admin@teamcentro.local",
  "password": "Admin@12345"
}
```

Platform admin login omits `companyCode`:

```json
{
  "email": "platform@teamcentro.local",
  "password": "Platform@12345"
}
```

Default seeded company admin:

```text
companyCode: TEAMCENTRO
email: admin@teamcentro.local
password: Admin@12345
```

Default seeded platform admin:

```text
email: platform@teamcentro.local
password: Platform@12345
```

A company login is bound to that company. Another company's ids return `404`. Platform admin can create companies, but cannot call company business APIs such as `/employees`.

Isolation is enforced in layers:

1. Every business query is scoped to the login company.
2. Composite foreign keys reject a row that points at another company's department, employee, shift, leave type, punch, or user.
3. PostgreSQL row-level security hides other companies even if a query forgets `company_id`.
4. Prisma also stamps and filters `companyId` on tenant models. Raw SQL still depends on RLS, so the database role must not bypass RLS.

## Companies APIs

| Method | Endpoint | Who | Purpose |
|---|---|---|---|
| GET | `/companies/me` | Company login | Current company |
| GET | `/companies` | PLATFORM_ADMIN | List companies |
| POST | `/companies` | PLATFORM_ADMIN | Create company, default leave types, default settings, and first ADMIN |
| GET | `/companies/:id` | PLATFORM_ADMIN | Get company by id |
| PATCH | `/companies/:id` | PLATFORM_ADMIN | Update name, timezone, or active status |

`POST /companies` body needs `name`, `code`, optional `timezone` (default `Asia/Kolkata`), and `admin.email`, `admin.firstName`, `admin.lastName`, `admin.password`. The first admin must change the temporary password after login. Create also writes default settings: full day 75%, half day 40%, short-day attendance off, half-day leave on, short and hourly leave off, payroll day basis `CALENDAR`. `CL` allows short and hourly leave.

## Users APIs

All `/users` routes require `ADMIN`. `POST /users` is for standalone logins and rejects an email that belongs to an employee. Name and email of a user linked to an employee are changed on the employee record.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/users` | Create user |
| GET | `/users` | List users (`linked=true` or `linked=false` filters by employee link) |
| GET | `/users/:id` | Get user by id |
| PATCH | `/users/:id` | Update user |
| POST | `/users/:id/reset-password` | Set a temporary password and log the user out everywhere |
| DELETE | `/users/:id` | Deactivate user |

## Departments APIs

`ADMIN` and `HR` can read and write. `MANAGER` can only read.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/organization/departments` | Create department |
| GET | `/organization/departments` | List departments (`page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder`) |
| GET | `/organization/departments/:id` | Get department by id |
| PATCH | `/organization/departments/:id` | Update or reactivate department |
| DELETE | `/organization/departments/:id` | Deactivate department |

`code` is unique, and `name` is unique ignoring case.

## Designations APIs

`ADMIN` and `HR` can read and write. `MANAGER` can only read.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/organization/designations` | Create designation |
| GET | `/organization/designations` | List designations (`page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder`) |
| GET | `/organization/designations/:id` | Get designation by id |
| PATCH | `/organization/designations/:id` | Update or reactivate designation |
| DELETE | `/organization/designations/:id` | Deactivate designation |

`code` is unique, and `name` is unique ignoring case.

## Employees APIs

`ADMIN` and `HR` can read and write. `MANAGER` can only read their own record and direct reports. The same team limit applies to shift assignments, punches, attendance, corrections, and leave. A record outside the team returns `404`.

`HR` can give employee logins only the `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER` role, and `GET /roles` shows HR only those roles. Only `ADMIN` can change the email of, deactivate, or reactivate an employee whose login has any other role. `TEAM_LEAD` leads project work and assigns members on those projects. It does not get manager leave or attendance authority. Reporting for leave stays Employee → `MANAGER`.

An employee is the HR record. A user is the login. Creating an employee can also create the login, and the login uses the employee email.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/employees` | Create employee, optionally with a login |
| GET | `/employees` | List employees (`page`, `pageSize`, `search`, `departmentId`, `designationId`, `isActive`, `sortBy`, `sortOrder`) |
| GET | `/employees/:id` | Get employee by id |
| PATCH | `/employees/:id` | Update or reactivate employee |
| POST | `/employees/:id/login` | Create a login for an employee who does not have one. `roleId` defaults to `EMPLOYEE` |
| POST | `/employees/:id/login/link` | Link an existing user with the same email (`ADMIN` only) |
| DELETE | `/employees/:id` | Deactivate employee and the linked login |

Department and designation must be active. A department or designation with active employees cannot be deactivated.

## Shifts APIs

`ADMIN` and `HR` can read and write. `MANAGER` can only read.

Times are office time in `Asia/Kolkata`, written as `HH:mm`. If `endTime` is earlier than `startTime`, the shift crosses midnight. Weekly off days use `0` for Sunday through `6` for Saturday.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/shifts` | Create shift |
| GET | `/shifts` | List shifts |
| GET | `/shifts/:id` | Get shift by id |
| PATCH | `/shifts/:id` | Update shift. Timing cannot change after the shift has been assigned |
| DELETE | `/shifts/:id` | Deactivate shift |
| POST | `/shifts/assignments` | Assign a shift to an employee from a date |
| GET | `/shifts/assignments` | Assignment history |
| GET | `/shifts/assignments/current/:employeeId` | Shift on a date, and whether that date is a weekly off or holiday |

A new assignment closes the previous one on the day before. Timing cannot change after a shift has been assigned. A shift stays active while an active employee is still on it. Employee responses include `currentShift` for today in `Asia/Kolkata`.

## Punches APIs

`ADMIN` and `HR` can record and read punches. `MANAGER` can only read their team. Punches are immutable.

Until office machines are connected, `ADMIN` or `HR` records `SIMULATOR` or `MANUAL` punches. `TERMINAL` punches stay reserved for ZKTeco, eSSL, and Realtime adapters. Employees can punch from web or mobile when the company enables self check-in. GPS and selfie punches are not accepted.

`punchedAt` must include a timezone, for example `2026-12-28T09:32:00+05:30`. A night-shift checkout after midnight stays on the previous shift date.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/punches` | Record a punch |
| GET | `/punches` | List punches (`employeeId`, `employeeCode`, `source`, `method`, `isIgnored`, `from`, `to`) |
| GET | `/punches/:id` | Get punch by id |

A shift assignment cannot start on or before a date that already has punches. A punch whose shift date falls in a `CLOSED` month returns `409`.

## Attendance APIs

`ADMIN` and `HR` can calculate attendance. `MANAGER` can read their team. A company holiday is `HOLIDAY`. Any login linked to an employee can read its own attendance.

Attendance is recalculated whenever a punch is recorded, and an hourly job closes the last three days of each active company in that company's timezone. The first punch is check-in. While the shift is running, `checkOutAt` stays `null` and the latest punch is shown in `lastPunchAt`. After the shift ends, the last punch becomes check-out and `isFinalized` becomes `true`. A job every 5 minutes finalizes ended shifts, and reads finalize them too. Summary time totals include only finalized days. Break follows the company's `attendanceBreakRule` (default `HALF_SHIFT`). Repeat punches inside `attendanceRepeatPunchMinutes` (default 1) are not check-out. A single distinct punch uses `attendanceSinglePunchStatus` (default `MISSING_PUNCH`). A full day needs the company's `attendanceFullDayPercent` (default 75) of scheduled minutes and a half day needs `attendanceHalfDayPercent` (default 40). If `attendanceShortDayEnabled` is true, a day at or above `attendanceShortDayPercent` and below the half-day percent is `SHORT_DAY`. Env percents are only the defaults used when a company is created. A shift that has not ended stays `IN_PROGRESS`. After a month is `CLOSED`, `POST /attendance/calculate` for a range that touches that month returns `409`. The hourly job skips closed dates. Reads stay allowed.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/attendance/calculate` | Calculate up to 31 days (`from`, `to`, `employeeId` or `departmentId`) |
| GET | `/attendance` | List days (`employeeId`, `departmentId`, `status`, `from`, `to`) |
| GET | `/attendance/summary` | Totals per employee (`month` or `from` and `to`) |
| GET | `/attendance/:id` | Get one attendance day with its punch timeline |
| GET | `/attendance/me` | Own attendance days |
| GET | `/attendance/me/summary` | Own attendance totals |
| GET | `/attendance/me/:id` | Own attendance day with its punch timeline |

## Corrections APIs

`ADMIN` and `HR` can correct punches. `MANAGER` can read their team's corrections. Any login linked to an employee can read its own corrections.

A punch is never edited or deleted. Adding a missing punch creates a `MANUAL` punch. Ignoring a punch sets `isIgnored` so attendance skips it. Restoring brings it back. Each action needs a reason and recalculates that day's attendance. A correction on a `CLOSED` month returns `409`.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/corrections/add` | Add a missing punch (`employeeId`, `punchedAt`, `reason`) |
| POST | `/corrections/ignore` | Ignore a punch (`punchId`, `reason`) |
| POST | `/corrections/restore` | Restore an ignored punch (`punchId`, `reason`) |
| GET | `/corrections` | List corrections (`employeeId`, `punchId`, `type`, `from`, `to`) |
| GET | `/corrections/:id` | Get one correction |
| GET | `/corrections/me` | Own corrections |
| GET | `/corrections/me/:id` | Own correction by id |

## Leaves APIs

Any login can read leave types. `ADMIN` and `HR` create, update, and deactivate leave types, and they manage balances and requests for others. `MANAGER` can read their team's requests and balances and approve or reject direct reports. Any login linked to an employee can apply, view, and cancel its own pending leave.

Seeded types are `CL`, `SL`, `EL` (paid) and `LWP` (unpaid). `CL` allows short and hourly leave. A paid request holds yearly balance as `pending`. Approval moves it to `used` and recalculates attendance up to today. Weekly offs and holidays are not charged. A request cannot cross a calendar year, overlap another pending or approved request, or start before joining. Half-day, short, and hourly leave are one working day. `FIRST_HALF` and `SECOND_HALF` can share a date. `SHORT` and `HOURLY` cannot share a date with other leave. Half-day charges `leaveHalfDayCharge` (default 0.5). Short leave charges `leaveShortCharge` (default 0.25). Hourly leave charges `hours / scheduled hours`. If the company switch for that day part is false, the request returns `409`. Pending leave does not change attendance. Approved full-day leave with no punches becomes `LEAVE`. Approved half-day leave with no punches becomes `HALF_DAY`. Approved short or hourly leave with no punches becomes `SHORT_DAY`.

| Method | Endpoint | Query or body | Who |
|---|---|---|---|
| GET | `/leaves/types` | Query optional: `page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder` | Any login |
| POST | `/leaves/types` | Body: `name`, `code`, optional `description`, `isPaid`, `allowHalfDay`, `allowShortLeave`, `allowHourlyLeave` | ADMIN, HR |
| GET | `/leaves/types/:id` | Path: type id | Any login |
| PATCH | `/leaves/types/:id` | Body: any of `name`, `code`, `description`, `isPaid`, `allowHalfDay`, `allowShortLeave`, `allowHourlyLeave`, `isActive` | ADMIN, HR |
| DELETE | `/leaves/types/:id` | No body | ADMIN, HR |
| GET | `/leaves/balances` | Query required: `employeeId`, `year` | ADMIN, HR, MANAGER |
| PUT | `/leaves/balances` | Body: `employeeId`, `leaveTypeId`, `year`, `allocated` | ADMIN, HR |
| GET | `/leaves/me/balances` | Query required: `year` | Linked employee |
| POST | `/leaves` | Body: `employeeId`, `leaveTypeId`, `from`, `to`, `reason`, optional `dayPart`, and `hours` for `HOURLY` | ADMIN, HR |
| POST | `/leaves/me` | Body: `leaveTypeId`, `from`, `to`, `reason`, optional `dayPart`, and `hours` for `HOURLY` | Linked employee |
| GET | `/leaves` | Query optional: `employeeId`, `departmentId`, `leaveTypeId`, `status`, `from`, `to`, `page`, `pageSize` | ADMIN, HR, MANAGER |
| GET | `/leaves/:id` | Path: request id | ADMIN, HR, MANAGER |
| POST | `/leaves/:id/approve` | Body optional: `note` | ADMIN, HR, reporting MANAGER |
| POST | `/leaves/:id/reject` | Body required: `note` | ADMIN, HR, reporting MANAGER |
| POST | `/leaves/:id/cancel` | No body | ADMIN, HR |
| GET | `/leaves/me` | Query optional: `leaveTypeId`, `status`, `from`, `to` | Linked employee |
| GET | `/leaves/me/:id` | Path: request id | Linked employee |
| POST | `/leaves/me/:id/cancel` | No body | Own pending request |

`GET /leaves/balances` without `employeeId` and `year` returns `422`. Use:

```http
GET /api/v1/leaves/balances?employeeId=<employee-id>&year=2026
```

Leave type CRUD is for `ADMIN` and `HR`. `DELETE /leaves/types/:id` deactivates the type. Send `PATCH /leaves/types/:id` with `{ "isActive": true }` to reactivate it. Create, approve, reject, and cancel return `409` when the leave dates touch a `CLOSED` month.

```json
{
  "name": "Compensatory Off",
  "code": "CO",
  "description": "Off against extra work",
  "isPaid": true,
  "allowHalfDay": true
}
```

## Months APIs

`ADMIN` and `HR` can read months and close an ended month. Only `ADMIN` can reopen a closed month. The calendar month uses the company timezone.

A previous month stays `OPEN` or `READY` until it is closed. `READY` means the month has ended and can be closed after blockers are cleared. Closing recalculates that month first. Close is refused when pending leave or a pending correction request overlaps the month, a day is still `IN_PROGRESS`, a day is `MISSING_PUNCH`, or an active employee with punches or leave in the month has no overlapping shift. After close, punch, correction, leave write, and attendance calculate for that month return `409`. Reads stay allowed.

| Method | Endpoint | Query or body | Who |
|---|---|---|---|
| GET | `/months` | Query optional: `year`, `status` (`OPEN`, `READY`, `CLOSED`) | ADMIN, HR |
| GET | `/months/:month` | Path: `YYYY-MM` | ADMIN, HR |
| POST | `/months/:month/close` | Body optional: `note` | ADMIN, HR |
| POST | `/months/:month/reopen` | Body required: `reason` | ADMIN |

```http
GET /api/v1/months?year=2026
GET /api/v1/months/2026-03
```

```json
POST /api/v1/months/2026-03/close
{ "note": "March attendance frozen" }
```

```json
POST /api/v1/months/2026-03/reopen
{ "reason": "Checkout correction needed" }
```

The current month and a future month cannot be closed. Reopen needs a reason of 5-500 characters. `GET /months/:month` returns blockers while the month is not closed.

## Holidays APIs

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/holidays` | Every company role | Optional `year`, or both `from` and `to` (at most 366 days). Default is the current year |
| GET | `/holidays/:id` | Every company role | Path id only |
| POST | `/holidays` | ADMIN, HR | `date`, `name`, optional `description` |
| PATCH | `/holidays/:id` | ADMIN, HR | Any of `date`, `name`, `description` |
| DELETE | `/holidays/:id` | ADMIN, HR | Path id only |

- One holiday per date in each company. It applies to the whole company. `date` is `YYYY-MM-DD` between 2000 and 2100, `name` is 2-120 characters, `description` is up to 500.
- Attendance on a holiday is `HOLIDAY`. Worked time is stored. Late, early leave, and scheduled minutes are 0. A holiday on the employee's weekly off stays `WEEKLY_OFF` and still carries `holiday`.
- Leave does not charge holidays. A request with no working day left returns `409`.
- Adding a holiday refunds that day on pending and approved leave. If no charged day is left, the request is cancelled and `cancellationReason` explains why.
- Removing a holiday charges that day again on pending and approved leave that covers it. Requests cancelled earlier stay cancelled.
- Moving a holiday applies both sides together. Inside one leave request the net change is 0.
- Existing attendance for the affected dates is recalculated in the same transaction. Future dates pick up the holiday when they are calculated.
- Any change to a holiday in a closed month returns `409`, including a rename. A change that would alter leave touching a closed month also returns `409`.
- If an employee lacks the balance to re-charge a day, the whole change returns `409` and nothing is saved. Add balance or cancel that leave, then retry.
- `503` means related attendance or leave was busy. Nothing was saved and the call can be retried.

## Settings APIs

Any company login can read settings. `ADMIN` and `HR` can update them. `PLATFORM_ADMIN` receives `403`. Each company sees only its own row.

| Method | Endpoint | Query or body | Who |
|---|---|---|---|
| GET | `/settings/status` | None | Public |
| GET | `/settings` | None | Any company login |
| PATCH | `/settings` | Body: any of `timezone`, attendance percents and short-day fields, break rule, repeat-punch minutes, single-punch status, leave switches and charges, `leaveHourlyMaxHours`, `payrollDayBasis` | ADMIN, HR |

```http
GET /api/v1/settings
PATCH /api/v1/settings
```

```json
{
  "attendanceShortDayEnabled": true,
  "leaveShortEnabled": true,
  "leaveHourlyEnabled": true,
  "leaveShortCharge": 0.25,
  "leaveHourlyMaxHours": 4
}
```

Example short leave after that patch, on casual leave:

```json
{
  "leaveTypeId": "<CL-id>",
  "from": "2026-12-16",
  "to": "2026-12-16",
  "dayPart": "SHORT",
  "reason": "Bank work in the afternoon"
}
```

Example hourly leave:

```json
{
  "leaveTypeId": "<CL-id>",
  "from": "2026-12-17",
  "to": "2026-12-17",
  "dayPart": "HOURLY",
  "hours": 2,
  "reason": "Hospital visit for two hours"
}
```

Short-day percent must stay below half-day percent, and half-day percent must stay below full-day percent. Short-leave charge cannot exceed the half-day charge. `payrollDayBasis` is `CALENDAR` or `WORKING` and is stored for later payroll. Changing settings does not rewrite a closed month. Defaults keep the old 75/40 attendance rule, half-day leave on, and short or hourly leave off.

## Tasks APIs

`GET /tasks/status` is public. Every other tasks call needs a company login. A project is a named team with one manager, optional team leads, and members who sit under a lead or directly under the manager. A project is optional on a task. One task can have many assignees, and each assignee keeps their own status and percent.

`ADMIN` and `HR` see every company task and can assign a department. `MANAGER` sees and assigns projects they manage, and without a project can assign one, several, or all (`TEAM`) of their direct reports. `TEAM_LEAD` sees project tasks and assigns members under them on that project. `EMPLOYEE` can create a personal task and cannot assign anyone else. Another manager cannot see a different manager's projects or tasks. A hidden or cross-company id returns `404`. HR reporting stays Employee → `MANAGER` and is separate from project teams.

| Method | Endpoint | Who | Query or body |
|---|---|---|---|
| GET | `/tasks/status` | Public | None |
| GET | `/tasks/projects` | Company login | Optional list filters. Non-admin logins see projects they belong to |
| POST | `/tasks/projects` | ADMIN, HR, MANAGER | `name`, optional `description`. ADMIN or HR send `managerEmployeeId` |
| POST/DELETE | `/tasks/projects/:id/leads` | ADMIN, HR, or project manager | Add `employeeId`; remove by employee id; that lead's members move directly under the manager |
| POST/PATCH/DELETE | `/tasks/projects/:id/members` | ADMIN, HR, or project manager | POST `employeeId` or `employeeIds` (1-50) with optional `leadEmployeeId` (omitted or `null` means directly under the manager). PATCH `leadEmployeeId` (id or `null`). DELETE by member employee id |
| GET/PATCH/DELETE | `/tasks/projects/:id` | Company login who belongs to the project; write by ADMIN, HR, or project manager | PATCH any of `name`, `description`, `isActive`, and ADMIN/HR `managerEmployeeId` |
| GET | `/tasks/assignees` | Company login | Optional `projectId`. Without it, lists who can be assigned on a non-project task |
| GET | `/tasks/me` | Linked employee | Same filters as `GET /tasks` |
| GET | `/tasks/team` | ADMIN, HR, MANAGER, TEAM_LEAD | Same filters as `GET /tasks` |
| POST | `/tasks` | Company login | `title`, optional `assignScope`, `assigneeIds`, `departmentId`, `projectId`, dates, `priority` |
| GET | `/tasks` | Company login | Optional status, priority, assignee, project, department, due, overdue, search |
| GET/PATCH | `/tasks/:id` | Visible task; update by ADMIN, HR, creator, or the project manager | PATCH metadata only |
| POST | `/tasks/:id/cancel` | Same as update, or personal creator | None |
| PATCH | `/tasks/:id/progress` | Assignee | `status` and/or `progressPercent` |
| POST/DELETE | `/tasks/:id/assignees` | Same as update | `employeeId` |
| POST/PATCH | `/tasks/:id/checklist` | Assignee, creator, ADMIN, HR | `title`, `isDone` |
| POST | `/tasks/:id/comments` | Anyone who can see the task | `body` |
| POST/DELETE | `/tasks/:id/proofs` | Assignee, creator, ADMIN, HR | `url` must be `http` or `https` |
| GET | `/tasks/:id/activity` | Anyone who can see the task | None |

```json
{
  "title": "Prepare client demo",
  "projectId": "project-uuid",
  "assignScope": "USERS",
  "assigneeIds": ["team-lead-uuid", "employee-uuid"],
  "priority": "HIGH",
  "dueDate": "2026-12-31"
}
```

```json
{
  "status": "IN_PROGRESS",
  "progressPercent": 40
}
```

## Self-service, notifications, and realtime APIs

Full details are in `docs/designations-and-employees-api.md`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/auth/forgot-password` | Public | Email a single-use reset link |
| POST | `/auth/reset-password` | Public | Set a new password and end all sessions |
| GET | `/employees/me` | Linked employee | Own profile |
| GET | `/employees/import/template` | ADMIN, HR | `xlsx` or `csv` template |
| POST | `/employees/import` | ADMIN, HR | All-or-nothing import of up to 500 employees; `?dryRun=true` previews |
| GET/POST | `/punches/me`, `/punches/me/today` | Linked employee | Self check-in when `attendanceSelfCheckInEnabled` is on |
| GET/POST | `/corrections/requests/me` | Linked employee | Create, list, cancel own correction requests |
| GET/POST | `/corrections/requests` | ADMIN, HR, MANAGER | Review, approve, reject |
| GET | `/dashboard` | Company login | Personal and team summary |
| GET/POST | `/notifications` | Company login | List, unread count, mark read |

Socket.IO clients connect with `auth: { token }` and receive `notification:new`, `notification:read`, `data:changed`, and `session:ended`. With Redis, events are shared across instances. Events run in-process after commit.

Password reset needs `APP_URL`, `SMTP_HOST`, and `MAIL_FROM` in production. Without them no links are issued. In development without SMTP the link is written to the log. See `.env.example`.

## Validation errors

Invalid input returns `422`. `fieldErrors` keys match the input names; errors about the whole request go to `formErrors`.

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": {
    "formErrors": [],
    "fieldErrors": {
      "name": ["Name must be at least 2 characters"]
    }
  }
}
```

## Setup

```bash
cd backend
copy .env.example .env
npm install
npx prisma migrate dev
npx prisma db seed
npm run dev
```

Health check: `GET http://localhost:4000/health`  
Readiness check: `GET http://localhost:4000/ready`

Each module currently exposes a readiness route, for example `GET http://localhost:4000/api/v1/employees/status`.

Redis is optional in development. If Redis is not running, the API still starts and rate limiting uses memory. Set `REDIS_REQUIRED=true` in production.

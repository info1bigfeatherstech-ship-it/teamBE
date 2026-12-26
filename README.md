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
| `users` | System users |
| `roles` | Roles and permissions |
| `employees` | Employee directory and profiles |
| `organization` | Departments, designations, org structure |
| `documents` | Employee documents |
| `shifts` | Shifts and weekly offs |
| `devices` | Office terminal registry |
| `punches` | Immutable punch events |
| `attendance` | Daily attendance calculation |
| `corrections` | Punch correction requests and approval |
| `leaves` | Leave types, balances, requests |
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
```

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
| POST | `/auth/login` | Login: access token in JSON, refresh token in `httpOnly` cookie |
| POST | `/auth/refresh` | Rotate refresh token (read from cookie, no body) |
| POST | `/auth/logout` | Revoke refresh token |
| GET | `/auth/me` | Current user |
| POST | `/auth/change-password` | Change password |

Default seeded admin:

```text
email: admin@teamcentro.local
password: Admin@12345
```

## Users APIs

All `/users` routes require `ADMIN`.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/users` | Create user |
| GET | `/users` | List users |
| GET | `/users/:id` | Get user by id |
| PATCH | `/users/:id` | Update user |
| DELETE | `/users/:id` | Deactivate user |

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

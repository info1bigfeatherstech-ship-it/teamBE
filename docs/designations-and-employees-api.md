# Team Centro API for Frontend

Frontend and developer handoff for Auth, Companies, Settings, Designations, Employees, Shifts, Punches, Attendance, Corrections, Leaves, Months, Holidays, and Tasks. This file is the API contract for the current backend. Keep it with the product so a later developer can implement the same screens without reading the source.

Base URL: `http://localhost:4001/api/v1`

Every protected request below needs:

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
```

`POST /auth/login` does not need a Bearer token. While a temporary password is pending, only `/auth/me`, `/auth/change-password`, `/auth/refresh`, and `/auth/logout` work.

Login, refresh, and logout must send cookies:

```js
fetch(url, { credentials: 'include' })
```

CORS currently allows `http://localhost:5173`. Another frontend origin must be added to `CORS_ORIGIN`.

## What each record means

| Record | Meaning | Example |
|---|---|---|
| Company | One tenant of the product | `TEAMCENTRO` |
| Company settings | That company's attendance, leave, payroll-day, and timezone rules | Full day 75%, short leave off, calendar payroll days |
| Role | What the person can do after login | `ADMIN`, `HR`, `MANAGER`, `TEAM_LEAD`, `EMPLOYEE` |
| Task project | Named project team owned by a manager, with team leads and members | Client demo |
| Task | One work item. A project is optional | Prepare the client demo |
| Task assignee | One person on a task, with their own status and percent | `IN_PROGRESS`, 40% |
| Department | Which part of the company | Sales |
| Designation | Job title | Sales Manager |
| User | Login account: email, password, role | `rahul@teamcentro.local` |
| Employee | HR record: code, department, designation, joining date | `EMP-001` |
| Shift | Office timing, grace, break, and weekly off | 09:30-18:30, Sunday off |
| Shift assignment | Which shift an employee follows from a date | `EMP-001` on General from 2026-04-01 |
| Punch | One office check-in or check-out event | `EMP-001` at 09:32 |
| Attendance | Calculated result for one employee on one day | `PRESENT`, 15 minutes late |
| Leave type | Company leave policy | `CL` paid, `LWP` unpaid |
| Leave balance | Yearly entitlement for one paid type | 12 allocated, 1 pending, 11 available |
| Leave request | One application from a date to a date | `PENDING`, then `APPROVED` |
| Attendance month | One company calendar month | `READY`, then `CLOSED` |

`POST /users` creates a standalone login for someone who is not an employee. It does not accept a department or designation, and it returns `409` when the email belongs to an employee.

An employee can exist without a login. Create an employee's login with the employee, or later with `POST /employees/:id/login`. The role is chosen when the login is created.

## Permissions

| API | ADMIN | HR | MANAGER | TEAM_LEAD | EMPLOYEE |
|---|---|---|---|---|---|
| Read departments, designations | Yes | Yes | Yes | No | No |
| Read employees | Yes | Yes | Own team | No | No |
| Create, update, deactivate departments, designations, employees | Yes | Yes | No | No | No |
| Read shifts | Yes | Yes | Yes | No | No |
| Read shift assignments, punches, attendance, corrections | Yes | Yes | Own team | No | No |
| Manage shifts, record punches, calculate attendance, correct punches | Yes | Yes | No | No | No |
| Read leave types | Yes | Yes | Yes | Yes | Yes |
| Manage leave types, balances, and requests for others | Yes | Yes | No | No | No |
| Read leave requests and balances | Yes | Yes | Own team | No | No |
| Approve or reject a direct report's leave | Yes | Yes | Yes | No | No |
| Approve or reject own leave | No | No | No | No | No |
| Give an employee login the `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER` role | Yes | Yes | No | No | No |
| Give an employee login `ADMIN`, `HR`, or a custom role | Yes | No | No | No | No |
| Link an existing user to an employee | Yes | No | No | No | No |
| Manage `/users` | Yes | No | No | No | No |
| Read own attendance with `/attendance/me` | Yes | Yes | Yes | Yes | Yes |
| Read own corrections with `/corrections/me` | Yes | Yes | Yes | Yes | Yes |
| Apply, view, and cancel own pending leave with `/leaves/me` | Yes | Yes | Yes | Yes | Yes |
| Read months and close an ended month | Yes | Yes | No | No | No |
| Reopen a closed month | Yes | No | No | No | No |
| Read holidays | Yes | Yes | Yes | Yes | Yes |
| Add, edit, delete holidays | Yes | Yes | No | No | No |
| Read own company with `/companies/me` | Yes | Yes | Yes | Yes | Yes |
| Create, list, or update companies | No | No | No | No | No |
| Read own company settings | Yes | Yes | Yes | Yes | Yes |
| Update own company settings | Yes | Yes | No | No | No |
| Create a personal task when the login is linked to an employee | Yes | Yes | Yes | Yes | Yes |
| Assign a task to other people or a team | Yes | Yes | Yes | Yes | No |
| Assign a whole department | Yes | Yes | No | No | No |
| Read every company task | Yes | Yes | No | No | No |
| Read own profile, dashboard, and notifications | Yes | Yes | Yes | Yes | Yes |
| Check in or out and request an attendance correction when linked to an employee | Yes | Yes | Yes | Yes | Yes |
| Approve or reject attendance correction requests | Yes | Yes | Direct reports | No | No |
| Import employees | Yes | Yes | No | No | No |

Company APIs above are for a company login. `PLATFORM_ADMIN` creates and manages companies, and receives `403` on company business APIs such as `/employees`.

`MANAGER` and `EMPLOYEE` receive `403` on write calls. Missing or expired login receives `401`. A record from another company returns `404`. Lists never include another company's rows.

The backend scopes every company request, rejects cross-company foreign keys, and uses PostgreSQL row-level security as a second lock. The frontend still sends only the logged-in company's ids.

### Manager team access

"Own team" means the manager's own employee record plus the employees whose `reportingManagerId` is that manager. Indirect reports are not included. It covers `/employees`, `/attendance`, `/attendance/summary`, `/punches`, `/corrections`, `/corrections/requests`, `/leaves`, `/leaves/balances`, and `/shifts/assignments`.

- Lists contain only team records. Filtering by an employee outside the team returns an empty list.
- Opening a record outside the team returns `404`. Approving or rejecting leave outside the team also returns `404`.
- A manager login without an active employee record sees empty lists and gets `404` on single records.
- A change of reporting manager applies on the next request.

## Common response

Success:

```json
{
  "success": true,
  "message": "Employee created successfully",
  "data": {}
}
```

List responses also include:

```json
{
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

Error:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": {
    "formErrors": [],
    "fieldErrors": {
      "departmentId": ["Department id must be a valid UUID"]
    }
  }
}
```

Show `details.fieldErrors.<field>[0]` under that input. Show `details.formErrors[0]` above the form. `409`, `404`, and `403` usually have only `message`.

| Status | Meaning |
|---|---|
| 401 | Not logged in, token expired, or session ended |
| 403 | Logged in, but this role cannot do it. Also `PASSWORD_CHANGE_REQUIRED` |
| 404 | Record not found |
| 409 | Duplicate, inactive department or designation, or rule conflict |
| 422 | Invalid input |

If a call returns `401`, call `POST /auth/refresh` once and retry. If refresh also returns `401`, send the user to login.

If a call returns `403` with `code: "PASSWORD_CHANGE_REQUIRED"`, open the change-password screen. Until the temporary password is replaced, only `/auth/me`, `/auth/change-password`, `/auth/refresh`, and `/auth/logout` work.

## Screen flow

1. Company login with `POST /auth/login` and `companyCode`, `email`, and `password`. Platform admin omits `companyCode`. Keep `accessToken` in memory. The refresh token stays in the cookie.
2. If login returns `user.mustChangePassword: true`, open the change-password screen immediately. Until that password is replaced, every business API returns `403` `PASSWORD_CHANGE_REQUIRED`. After `POST /auth/change-password`, login again with the new password.
3. After a company login, `GET /companies/me` returns the current company. After a platform-admin login, show the company list and create-company form. Platform admin cannot open company business screens.
4. A newly created company is not ready for HR work until its first admin logs in, changes the temporary password, and logs in again.
5. Designation screen: list, create, edit, deactivate designations.
6. Employee screen: load active departments and designations for the dropdowns.
7. If the employee should log in, send `login.password`. `login.roleId` is optional and defaults to `EMPLOYEE`.
8. Employee list can filter by department and designation.
9. Shift screen: create shifts, then assign a shift to an employee from a date.
10. Punch screen: view punches. Until machines are connected, ADMIN or HR can record test punches.
11. Attendance screen: view daily attendance and the monthly summary.
12. Correction screen: ADMIN or HR adds a missing punch, ignores a wrong punch, or restores an ignored punch. Reason is required.
13. Employee self-service: show `/attendance/me`, `/attendance/me/summary`, `/corrections/me`, `/leaves/me`, and `/leaves/me/balances`. `TEAM_LEAD` uses the same self-service calls.
14. Leave screen: allocate yearly paid balances, then approve or reject pending requests. Approved leave updates attendance. `MANAGER` approves only a direct report. `TEAM_LEAD` cannot approve leave.
15. Project team screen: manager creates a project and adds members. Team leads are optional: a member sits under a lead or directly under the manager. Use `GET /tasks/projects/:id` to show the team.
16. Tasks screen: list visible tasks, create a personal or assigned task, update own progress, and add checklist items, comments, and proof links. Load projects from `GET /tasks/projects`. For an assign form, load `GET /tasks/assignees?projectId=`, or `GET /tasks/assignees` for a task without a project.

Dropdown calls:

| Dropdown | Call |
|---|---|
| Department | `GET /organization/departments?isActive=true&pageSize=100` |
| Designation | `GET /organization/designations?isActive=true&pageSize=100` |
| Role, for ADMIN and HR | `GET /roles?isActive=true&pageSize=100` |
| Reporting manager | `GET /employees?isActive=true&pageSize=100` |
| Shift | `GET /shifts?isActive=true&pageSize=100` |
| Leave type | `GET /leaves/types?isActive=true&pageSize=100` |
| User to link, for ADMIN | `GET /users?linked=false&isActive=true&search=<employee-email>` |
| Task assignee | `GET /tasks/assignees?projectId=` on a project, `GET /tasks/assignees` without one |
| Task project | `GET /tasks/projects?isActive=true&pageSize=100` |

`GET /roles` returns every role to ADMIN and only `EMPLOYEE`, `TEAM_LEAD`, and `MANAGER` to HR. For HR, `GET /roles/:id` returns `404` for any other role. Only ADMIN can call `/users` and `/roles` write APIs. Creating an employee login does not use `/users`; it uses the employee API.

## Login and company

Auth calls that do not need a Bearer token: `POST /auth/login`, `POST /auth/refresh`, and `POST /auth/logout`. Refresh and logout still need `credentials: 'include'` because the refresh token is an `httpOnly` cookie.

| Method | URL | Who | Query or body |
|---|---|---|---|
| POST | `/auth/login` | Public | Company: `companyCode`, `email`, `password`. Platform admin: `email`, `password` |
| POST | `/auth/refresh` | Logged-in browser | No body. Cookie only |
| POST | `/auth/logout` | Optional token or cookie | No body |
| GET | `/auth/me` | Any logged-in user, including temporary password | No query or body |
| POST | `/auth/change-password` | Any logged-in user, including temporary password | Body: `currentPassword`, `newPassword` |
| GET | `/companies/me` | Company login after password change | No query or body |
| GET | `/companies` | PLATFORM_ADMIN | Optional query: `page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder` |
| POST | `/companies` | PLATFORM_ADMIN | Body: `name`, `code`, optional `timezone`, and `admin` |
| GET | `/companies/:id` | PLATFORM_ADMIN | Path company UUID. No body |
| PATCH | `/companies/:id` | PLATFORM_ADMIN | Body: any of `name`, `timezone`, `isActive` |

### Company login

```http
POST /api/v1/auth/login
```

```json
{
  "companyCode": "TEAMCENTRO",
  "email": "admin@teamcentro.local",
  "password": "Admin@12345"
}
```

No query. `companyCode` is 2-50 characters, starts with a letter, and uses `A-Z`, `0-9`, and `_`. A company user who omits `companyCode` receives `401`. Wrong company, email, or password also returns `401`. An inactive company returns `403`. After 5 wrong passwords the account locks for 15 minutes and login returns `403`.

Success `200`:

```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "jwt",
    "tokenType": "Bearer",
    "expiresIn": "15m",
    "user": {
      "id": "uuid",
      "email": "admin@teamcentro.local",
      "firstName": "Team",
      "lastName": "Admin",
      "fullName": "Team Admin",
      "isActive": true,
      "mustChangePassword": false,
      "role": { "id": "uuid", "name": "Administrator", "code": "ADMIN" },
      "company": {
        "id": "uuid",
        "name": "Team Centro",
        "code": "TEAMCENTRO",
        "timezone": "Asia/Kolkata"
      }
    }
  }
}
```

The login response `user.company` has `id`, `name`, `code`, and `timezone`. Platform admin has `user.company: null`. Keep `accessToken` in memory. Do not store the refresh token in JavaScript.

### Platform admin login

```http
POST /api/v1/auth/login
```

```json
{
  "email": "platform@teamcentro.local",
  "password": "Platform@12345"
}
```

No `companyCode`. No query.

### First admin of a new company

Creating a company also creates its first `ADMIN` with a temporary password. That admin can log in, but cannot open company screens yet.

1. Platform admin creates the company with `POST /companies`.
2. First admin logs in with that company's `companyCode`, email, and the temporary password from the create form.
3. Login succeeds, and `user.mustChangePassword` is `true`.
4. Any later call such as `GET /companies/me` or `GET /organization/departments` returns:

```json
{
  "success": false,
  "message": "Change your temporary password to continue",
  "code": "PASSWORD_CHANGE_REQUIRED"
}
```

5. Frontend opens the change-password screen. Until the password is replaced, only `/auth/me`, `/auth/change-password`, `/auth/refresh`, and `/auth/logout` work.
6. After password change, every session of that user ends. Login again with the new password.
7. Then `GET /companies/me` works, and the admin can create departments, designations, employees, and shifts.

The same temporary-password rule applies to every login created by an admin: first company admin, `POST /users`, employee login, and password reset.

### Current user

```http
GET /api/v1/auth/me
Authorization: Bearer <accessToken>
```

No query or body. Works while `mustChangePassword` is still `true`. Use this to decide whether to show the change-password screen.

### Change password

```http
POST /api/v1/auth/change-password
Authorization: Bearer <accessToken>
```

```json
{
  "currentPassword": "CompanyAdmin@123",
  "newPassword": "NewAdmin@123"
}
```

No query. `newPassword` must be 8-72 characters, with upper case, lower case, and a number, and must differ from `currentPassword`. Wrong current password returns `422` on `currentPassword`. Success `200`:

```json
{
  "success": true,
  "message": "Password changed successfully. Please login again.",
  "data": null
}
```

The refresh cookie is cleared. Send the user to login. Do not reuse the old access token.

If the temporary password expires before it is changed, login returns `403` `TEMPORARY_PASSWORD_EXPIRED`. An admin must reset the password.

### Refresh and logout

```http
POST /api/v1/auth/refresh
```

No body and no query. Send cookies. Success returns a new `accessToken` and user.

```http
POST /api/v1/auth/logout
```

No body and no query. Clears the cookie and ends that login.

### Current company

```http
GET /api/v1/companies/me
Authorization: Bearer <company-accessToken>
```

No query or body. Needs a company login after the temporary password is changed. Platform admin receives `403`.

```json
{
  "id": "uuid",
  "name": "Team Centro",
  "code": "TEAMCENTRO",
  "timezone": "Asia/Kolkata",
  "isActive": true
}
```

### Platform admin company APIs

These need a platform-admin login. A company admin receives `403`.

`GET /companies`

Query, all optional: `page`, `pageSize`, `search`, `isActive`, `sortBy` (`name`, `code`, `createdAt`, `updatedAt`), `sortOrder` (`asc`, `desc`). No body.

`POST /companies`

```json
{
  "name": "Acme Pvt Ltd",
  "code": "ACME",
  "timezone": "Asia/Kolkata",
  "admin": {
    "email": "admin@acme.local",
    "firstName": "Acme",
    "lastName": "Admin",
    "password": "CompanyAdmin@123"
  }
}
```

No query. Success `201` returns `company` and `admin`. The first admin has `mustChangePassword: true`. Creating a company also creates default leave types `CL`, `SL`, `EL`, and `LWP`, plus default settings: full day 75%, half day 40%, short-day attendance off, half-day leave on, short and hourly leave off, payroll day basis `CALENDAR`. `CL` allows short and hourly leave. `SL`, `EL`, and `LWP` do not. Duplicate `code` returns `409`. Invalid timezone or weak admin password returns `422`. Give the first admin the company code, email, and temporary password. They must change that password before using the product.

`GET /companies/:id`

Path company UUID. No query or body.

`PATCH /companies/:id`

```json
{ "isActive": false }
```

No query. Body may also send `name` or `timezone`. After deactivate, that company's logins return `403`. Company `code` cannot be changed.

## Designations

`code` is unique. `name` is unique ignoring case, so `Manager` and `manager` are the same designation. Extra spaces in `name` are collapsed. `code` is stored in uppercase.

A designation with active employees cannot be deactivated.

### Create

`POST /organization/designations`

```json
{
  "name": "Sales Manager",
  "code": "SM",
  "description": "Leads the sales team"
}
```

| Field | Required | Rule |
|---|---|---|
| `name` | Yes | 2-80 characters |
| `code` | Yes | 2-50 characters, starts with a letter, only `A-Z`, `0-9`, `_` |
| `description` | No | Max 255 |

Success: `201`.

### List

`GET /organization/designations`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `search` | Name or code, max 80 | - |
| `isActive` | `true` or `false` | Both |
| `sortBy` | `name`, `code`, `createdAt`, `updatedAt` | `name` |
| `sortOrder` | `asc` or `desc` | `asc` |

Example: `/organization/designations?search=manager&isActive=true&page=1&pageSize=20`

### Get one

`GET /organization/designations/:id`

### Update or reactivate

`PATCH /organization/designations/:id`

Send at least one field. Send `"isActive": true` to activate again. Send `"description": null` to clear the description.

```json
{
  "name": "Senior Sales Manager",
  "isActive": true
}
```

### Deactivate

`DELETE /organization/designations/:id`

The row stays in the database with `isActive: false`. Deleting an already inactive designation returns `409`. Deleting a designation used by an active employee returns `409`.

### Designation object

```json
{
  "id": "uuid",
  "name": "Sales Manager",
  "code": "SM",
  "description": "Leads the sales team",
  "isActive": true,
  "createdAt": "2026-12-28T04:30:00.000Z",
  "updatedAt": "2026-12-28T04:30:00.000Z"
}
```

## Departments needed by the employee form

Department APIs already exist and follow the same pattern.

| Method | URL | Purpose |
|---|---|---|
| POST | `/organization/departments` | Create |
| GET | `/organization/departments` | List |
| GET | `/organization/departments/:id` | Get one |
| PATCH | `/organization/departments/:id` | Update or reactivate |
| DELETE | `/organization/departments/:id` | Deactivate |

A department with active employees cannot be deactivated.

## Employees

### Create without a login

`POST /employees`

```json
{
  "employeeCode": "EMP-001",
  "firstName": "Rahul",
  "lastName": "Sharma",
  "email": "rahul@teamcentro.local",
  "phone": "+919876543210",
  "departmentId": "department-uuid",
  "designationId": "designation-uuid",
  "reportingManagerId": null,
  "dateOfJoining": "2026-04-01",
  "employmentType": "FULL_TIME"
}
```

### Create with a login

Add this to the same body:

```json
{
  "login": {
    "roleId": "employee-role-uuid",
    "password": "Temp@12345"
  }
}
```

The login uses the employee email. The password is temporary. The response never includes the password. On first login, `mustChangePassword` is `true`.

| Login field | Required | Rule |
|---|---|---|
| `roleId` | No | Active role. Defaults to the `EMPLOYEE` role. HR can send only `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER`; any other role returns `403` |
| `password` | Yes | 8-72 characters with uppercase, lowercase, and a number |

### Create a login later

`POST /employees/:id/login`

```json
{
  "roleId": "employee-role-uuid",
  "password": "Temp@12345"
}
```

The same login fields apply. Success: `201`. If the employee already has a login, the API returns `409`. If the employee is inactive, the API returns `409`. If a standalone user already has the employee email, the API returns `409`; link that user instead. An employee with direct reports must receive the `MANAGER` login. A project manager must keep `MANAGER`. A project team lead must keep `TEAM_LEAD`.

### Protected employee logins

When an employee's linked login has a role other than `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER`, only ADMIN can:

- change that employee's `email`
- deactivate that employee with `DELETE /employees/:id`
- reactivate that employee

HR receives `403` for these actions. HR can still edit the other employee fields, such as phone, department, and designation. Sending the unchanged `email` is accepted. Hide or disable these actions for HR when `employee.user.role.code` is not `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER`.

### Link an existing user

`POST /employees/:id/login/link`

Only ADMIN can call this. Use it when a standalone user was created with the same email as an employee who has no login.

```json
{
  "userId": "user-uuid"
}
```

Success: `200` with the employee object. The user keeps its role and password. The user's first and last name are replaced with the employee's name.

| Status | When |
|---|---|
| 403 | Caller is not ADMIN |
| 404 | Employee or user not found |
| 409 | Employee or user is inactive, either one is already linked, the user's role is inactive, or the emails do not match |
| 422 | Missing or invalid `userId` |

If the emails differ, update the employee email to the user's email before linking.

### Users linked to employees

These `/users` rules apply to ADMIN screens:

- `POST /users` returns `409` when the email belongs to an employee. Changing a standalone user's email to an employee email also returns `409`.
- `PATCH /users/:id` cannot change `email`, `firstName`, or `lastName` of a linked user and returns `409`. Change them with `PATCH /employees/:id`. Sending the current values is accepted. Role and `isActive` can still be changed.
- A linked user cannot be reactivated while the employee is inactive. Reactivate the employee instead.
- Each user in `/users` responses includes `employee: { "id", "employeeCode", "isActive" }`, or `null` when the user is standalone.
- `GET /users?linked=true` lists linked users and `GET /users?linked=false` lists standalone users.

### Employee fields

| Field | Create | Update | Rule |
|---|---|---|---|
| `employeeCode` | Required | Optional | Unique, 2-30 characters, starts with a letter or number, only `A-Z`, `0-9`, `_`, `-`. Stored uppercase |
| `firstName` | Required | Optional | 2-80 characters |
| `lastName` | Required | Optional | 2-80 characters |
| `email` | Required | Optional | Unique, at most 160 characters. Stored lowercase |
| `phone` | Optional | Optional | 10-15 digits, optional leading `+`. Send `null` to clear |
| `departmentId` | Required | Optional | Must be an active department |
| `designationId` | Required | Optional | Must be an active designation |
| `reportingManagerId` | Optional | Optional | Active employee. Cannot be the same employee. Cannot create a cycle. If that employee has a login, the role must be `MANAGER`. `TEAM_LEAD` cannot be the HR reporting manager. Send `null` to clear |
| `dateOfJoining` | Required | Optional | `YYYY-MM-DD`. Cannot be moved after an existing shift assignment |
| `employmentType` | Required | Optional | `FULL_TIME`, `PART_TIME`, `CONTRACT`, `INTERN` |
| `login` | Optional | Not used | Only on create |
| `isActive` | Not used | Optional | `true` reactivates the employee. `false` is rejected; use DELETE |

### List

`GET /employees`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `search` | Code, name, or email | - |
| `departmentId` | UUID | - |
| `designationId` | UUID | - |
| `isActive` | `true` or `false` | Both |
| `sortBy` | `employeeCode`, `firstName`, `lastName`, `dateOfJoining`, `createdAt`, `updatedAt` | `firstName` |
| `sortOrder` | `asc` or `desc` | `asc` |

Example: `/employees?departmentId=<uuid>&isActive=true&page=1&pageSize=20`

### Get one

`GET /employees/:id`

### Update

`PATCH /employees/:id`

Send only the fields that changed. Changing name or email also updates the linked login.

```json
{
  "designationId": "new-designation-uuid",
  "phone": null
}
```

To reactivate:

```json
{
  "isActive": true
}
```

Reactivating an inactive employee also reactivates the linked login. Sending `isActive: true` for an employee who is already active leaves the login as it is. Reactivation returns `409` when the employee's department, designation, or assigned shift is inactive. Activate that record first.

### Deactivate

`DELETE /employees/:id`

The employee stays in the database with `isActive: false`. If a login is linked, that login is deactivated and its sessions end immediately. Deleting an already inactive employee returns `409`.

### Employee object

```json
{
  "id": "uuid",
  "employeeCode": "EMP-001",
  "firstName": "Rahul",
  "lastName": "Sharma",
  "fullName": "Rahul Sharma",
  "email": "rahul@teamcentro.local",
  "phone": "+919876543210",
  "dateOfJoining": "2026-04-01",
  "employmentType": "FULL_TIME",
  "isActive": true,
  "department": {
    "id": "uuid",
    "name": "Sales",
    "code": "SALES",
    "isActive": true
  },
  "designation": {
    "id": "uuid",
    "name": "Sales Manager",
    "code": "SM",
    "isActive": true
  },
  "reportingManager": null,
  "currentShift": {
    "assignmentId": "uuid",
    "effectiveFrom": "2026-04-01",
    "id": "shift-uuid",
    "name": "General",
    "code": "GENERAL",
    "startTime": "09:30",
    "endTime": "18:30",
    "crossesMidnight": false
  },
  "user": {
    "id": "uuid",
    "email": "rahul@teamcentro.local",
    "isActive": true,
    "mustChangePassword": true,
    "role": {
      "id": "uuid",
      "name": "Employee",
      "code": "EMPLOYEE"
    }
  },
  "createdAt": "2026-12-28T04:30:00.000Z",
  "updatedAt": "2026-12-28T04:30:00.000Z"
}
```

`user` is `null` when the employee has no login. `reportingManager` is `null` when none is assigned. `currentShift` is the shift for today in the company timezone, or `null` when none is assigned for today.

## Shifts

All times use office time in the company timezone and the `HH:mm` format. If `endTime` is earlier than `startTime`, the shift crosses midnight and `crossesMidnight` is `true`.

Weekly off days: `0` Sunday, `1` Monday, `2` Tuesday, `3` Wednesday, `4` Thursday, `5` Friday, `6` Saturday.

### Create

`POST /shifts`

```json
{
  "name": "General",
  "code": "GENERAL",
  "description": "Day shift",
  "startTime": "09:30",
  "endTime": "18:30",
  "graceMinutes": 10,
  "breakMinutes": 60,
  "weeklyOffDays": [0]
}
```

| Field | Required | Rule |
|---|---|---|
| `name` | Yes | 2-80 characters, unique ignoring case |
| `code` | Yes | 2-50 characters, starts with a letter, only `A-Z`, `0-9`, `_`. Stored uppercase |
| `description` | No | Max 255 |
| `startTime` | Yes | `HH:mm`, 00:00-23:59 |
| `endTime` | Yes | `HH:mm`, different from `startTime` |
| `graceMinutes` | No | 0-180, default 0 |
| `breakMinutes` | No | 0-180 and shorter than the shift, default 0 |
| `weeklyOffDays` | No | Unique numbers 0-6, at most 6 days, default `[]` |

Success: `201`.

### List

`GET /shifts`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `search` | Name or code, max 80 | - |
| `isActive` | `true` or `false` | Both |
| `sortBy` | `name`, `code`, `startTime`, `createdAt`, `updatedAt` | `name` |
| `sortOrder` | `asc` or `desc` | `asc` |

### Get one

`GET /shifts/:id`

### Update or reactivate

`PATCH /shifts/:id`

Send at least one field. `isActive: true` reactivates the shift.

After a shift has been assigned to anyone, `startTime`, `endTime`, `graceMinutes`, `breakMinutes`, and `weeklyOffDays` cannot change. Sending the same values is accepted. To change timing, create a new shift and assign employees to it. Disable those inputs on the edit form when the shift has assignments, which you can check with `GET /shifts/assignments?shiftId=<uuid>&pageSize=1`.

### Deactivate

`DELETE /shifts/:id`

Returns `409` while an active employee is on this shift today or has a future assignment to it.

### Shift object

```json
{
  "id": "uuid",
  "name": "General",
  "code": "GENERAL",
  "description": "Day shift",
  "startTime": "09:30",
  "endTime": "18:30",
  "crossesMidnight": false,
  "graceMinutes": 10,
  "breakMinutes": 60,
  "weeklyOffDays": [0],
  "weeklyOffNames": ["Sunday"],
  "isActive": true,
  "createdAt": "2026-12-28T04:30:00.000Z",
  "updatedAt": "2026-12-28T04:30:00.000Z"
}
```

## Shift assignments

### Assign or change a shift

`POST /shifts/assignments`

```json
{
  "employeeId": "employee-uuid",
  "shiftId": "shift-uuid",
  "effectiveFrom": "2026-06-01"
}
```

All three fields are required. The previous assignment ends on the day before `effectiveFrom`, and its history is kept. Success: `201`.

| `409` message | Meaning |
|---|---|
| Cannot assign a shift to an inactive employee | Employee is inactive |
| Cannot assign an inactive shift | Shift is inactive |
| Shift cannot start before the employee joining date | `effectiveFrom` is before joining |
| New shift must start after the current shift start date | Choose a later date |
| Employee is already on this shift | Same shift selected |
| Punches are already recorded on or after this date. Choose a later start date. | Attendance already exists for those days |

### History

`GET /shifts/assignments`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `employeeId` | UUID | All |
| `shiftId` | UUID | All |

Newest assignment comes first. `effectiveTo: null` means the assignment is open.

```json
{
  "id": "uuid",
  "effectiveFrom": "2026-06-01",
  "effectiveTo": null,
  "createdAt": "2026-12-28T04:30:00.000Z",
  "shift": { "id": "shift-uuid", "name": "General" },
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true
  }
}
```

`shift` contains the full shift object.

### Shift on a date

`GET /shifts/assignments/current/:employeeId?date=2026-06-07`

`date` is optional and defaults to today.

```json
{
  "date": "2026-06-07",
  "weekday": 0,
  "weekdayName": "Sunday",
  "isWeeklyOff": true,
  "holiday": null,
  "assignment": { "id": "uuid" }
}
```

`assignment` is the full assignment object. `holiday` is `{ "id", "name" }` on a company holiday. Returns `404` when the employee does not exist or has no shift on that date.

## Punches

Punches come from office biometric machines, or from web and mobile when the company enables self check-in (see "Self check-in"). There is no GPS or selfie punch. Until machines are connected, ADMIN or HR can record `SIMULATOR` or `MANUAL` punches. Punches cannot be edited or deleted.

### Record

`POST /punches`

```json
{
  "employeeCode": "EMP-001",
  "punchedAt": "2026-12-28T09:32:00+05:30",
  "method": "FINGERPRINT",
  "source": "SIMULATOR"
}
```

| Field | Required | Rule |
|---|---|---|
| `employeeCode` | Yes | Existing active employee code |
| `punchedAt` | Yes | ISO datetime with timezone, such as `+05:30` or `Z`. Not in the future |
| `source` | Yes | `SIMULATOR` or `MANUAL`. `TERMINAL` is reserved for machines |
| `method` | Yes | `FINGERPRINT` or `FACE` with `SIMULATOR`. `MANUAL` with `MANUAL` |
| `deviceId` | No | Max 80 |
| `siteId` | No | Max 80 |
| `vendor` | No | Max 40 |
| `rawEventId` | No | Max 80, unique across punches |

Success: `201`. Recording a punch also updates that day's attendance.

### List

`GET /punches`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `employeeId` | UUID | All |
| `employeeCode` | Employee code | All |
| `source` | `TERMINAL`, `MANUAL`, `SIMULATOR`, `WEB`, `MOBILE` | All |
| `method` | `FINGERPRINT`, `FACE`, `MANUAL`, `SELF` | All |
| `isIgnored` | `true` or `false` | Both |
| `from` | `YYYY-MM-DD`, office date | - |
| `to` | `YYYY-MM-DD`, office date | - |
| `sortBy` | `punchedAt`, `officeDate`, `createdAt` | `punchedAt` |
| `sortOrder` | `asc` or `desc` | `desc` |

To see one employee's punches, use `/punches?employeeId=<employee-uuid>`.

### Get one

`GET /punches/:id`

`:id` is the punch id.

### Punch object

```json
{
  "id": "uuid",
  "employeeId": "employee-uuid",
  "employeeCode": "EMP-001",
  "punchedAt": "2026-12-28T04:02:00.000Z",
  "officeDate": "2026-12-28",
  "shiftDate": "2026-12-28",
  "shiftId": "shift-uuid",
  "shift": {
    "id": "shift-uuid",
    "name": "General",
    "code": "GENERAL",
    "startTime": "09:30",
    "endTime": "18:30",
    "crossesMidnight": false
  },
  "method": "FINGERPRINT",
  "source": "SIMULATOR",
  "isIgnored": false,
  "deviceId": null,
  "siteId": null,
  "vendor": null,
  "rawEventId": null,
  "recordedByUserId": "user-uuid",
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true
  },
  "createdAt": "2026-12-28T04:02:01.000Z"
}
```

`punchedAt` is returned in UTC. Convert it to the company timezone for display. `shiftDate` is the attendance day the punch belongs to. A night-shift checkout after midnight has the previous date as `shiftDate`.

## Attendance

One record exists per employee per day. Attendance updates when a punch is recorded, and the server recalculates the last three days every hour. Every 5 minutes the server also finalizes days whose shift has ended. Reading attendance finalizes ended shifts in that request as well, so a finished shift is not shown as running.

### How it is calculated

- The first punch is check-in. The latest punch is always stored in `lastPunchAt`.
- Check-out is decided only after the shift ends. While `isFinalized` is `false`, `checkOutAt` and `checkOutTime` are `null`. Once the shift ends, the last punch becomes check-out. The same rule applies on a weekly off.
- A repeat punch within the company's `attendanceRepeatPunchMinutes` of check-in is not a check-out. Default is 1 minute. `0` means any later punch is a check-out.
- `workedMinutes` is counted from check-in to the latest distinct punch, including while the shift is running.
- Arriving after the grace period counts late minutes from the shift start.
- Leaving before the shift ends counts early leave minutes. This is filled only after the shift ends.
- Break follows `attendanceBreakRule`. Default `HALF_SHIFT` deducts the break only when the employee stayed at least half of the shift. `ALWAYS` always deducts the break. `NEVER` never deducts it.
- `scheduledMinutes` is the shift length minus the break.
- Approved hourly leave adds those hours to counted minutes. Example: 6 hours punched on an 8-hour shift plus 2 hours hourly leave counts as 8 hours.
- If the company enables `attendanceShortDayEnabled`, a finished day below the half-day percent but at or above `attendanceShortDayPercent` is `SHORT_DAY`. Default short-day percent is 25 and the switch is off, so those days stay `ABSENT`.

| Status | Meaning |
|---|---|
| `IN_PROGRESS` | Shift has started and has not ended |
| `PRESENT` | Worked at least the company's full-day percent of scheduled minutes. Default 75 |
| `HALF_DAY` | Worked at least the company's half-day percent of scheduled minutes. Default 40 |
| `SHORT_DAY` | Worked at least the short-day percent and less than the half-day percent, and the company enabled short-day attendance |
| `ABSENT` | No punch, or worked less than the company's half-day percent when short-day attendance is off, or less than the short-day percent when it is on |
| `MISSING_PUNCH` | Only one distinct punch, unless the company sets `attendanceSinglePunchStatus` to `ABSENT` or `HALF_DAY` |
| `WEEKLY_OFF` | Weekly off day. Work done on that day is still stored |
| `HOLIDAY` | Company holiday on a working day. Work is stored with no late or early leave minutes |
| `LEAVE` | Approved full-day leave and no punch that day |
| `HALF_DAY` | Also used when approved half-day leave has no punch |
| `SHORT_DAY` | Also used when approved short or hourly leave has no punch |

Example without short-day attendance: shift 09:30-18:30, 60 minute break, 480 scheduled minutes. Punches 09:30 and 12:00 count 150 minutes, which is below 40%, so the day is `ABSENT`. After `PATCH /settings` with `{ "attendanceShortDayEnabled": true }`, the same day is `SHORT_DAY` because 150 minutes is at least 25% of 480.

### Calculate

`POST /attendance/calculate`

```json
{
  "from": "2026-12-01",
  "to": "2026-12-28",
  "departmentId": "department-uuid"
}
```

| Field | Required | Rule |
|---|---|---|
| `from` | Yes | `YYYY-MM-DD`, today or earlier |
| `to` | No | Defaults to `from`. At most 31 days in total, today or earlier |
| `employeeId` | No | Calculate one employee |
| `departmentId` | No | Calculate one department. Do not send with `employeeId` |

With neither `employeeId` nor `departmentId`, every employee with a shift is calculated. Running it again updates the same records.

```json
{
  "from": "2026-12-01",
  "to": "2026-12-28",
  "employeesProcessed": 20,
  "recordsCalculated": 560,
  "failedEmployeeIds": []
}
```

If `failedEmployeeIds` is not empty, show a warning and allow a retry.

If the range touches a `CLOSED` month, the call returns `409`. The hourly job skips closed dates and still calculates open dates in the lookback window.

### List

`GET /attendance`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `employeeId` | UUID | All |
| `departmentId` | UUID | All |
| `status` | One attendance status | All |
| `from` | `YYYY-MM-DD` | Start of current month |
| `to` | `YYYY-MM-DD` | End of current month |
| `sortBy` | `date`, `status`, `lateMinutes`, `workedMinutes`, `calculatedAt` | `date` |
| `sortOrder` | `asc` or `desc` | `desc` |

The range can be at most 93 days. `meta` also returns the `from` and `to` that were used.

### Get one

`GET /attendance/:id`

### Attendance object

```json
{  
  "id": "uuid",
  "date": "2026-12-28",
  "status": "PRESENT",
  "isWeeklyOff": false,
  "checkInAt": "2026-12-28T04:15:00.000Z",
  "checkOutAt": "2026-12-28T13:00:00.000Z",
  "checkInTime": "09:45",
  "checkOutTime": "18:30",
  "lastPunchAt": "2026-12-28T13:00:00.000Z",
  "lastPunchTime": "18:30",
  "shiftEndsAt": "2026-12-28T13:00:00.000Z",
  "isFinalized": true,
  "punchCount": 2,
  "scheduledMinutes": 480,
  "workedMinutes": 465,
  "lateMinutes": 15,
  "earlyLeaveMinutes": 0,
  "leaveRequestId": null,
  "leaveDayPart": null,
  "holiday": null,
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true,
    "department": { "id": "uuid", "name": "Sales", "code": "SALES" }
  },
  "shift": {
    "id": "shift-uuid",
    "name": "General",
    "code": "GENERAL",
    "startTime": "09:30",
    "endTime": "18:30",
    "crossesMidnight": false
  },
  "calculatedAt": "2026-12-28T13:00:01.000Z"
}
```

`checkInTime`, `checkOutTime`, and `lastPunchTime` are already in office time. These fields are `null` when missing.

| Field | Meaning |
|---|---|
| `lastPunchAt`, `lastPunchTime` | Latest punch of the day, during and after the shift |
| `shiftEndsAt` | Time when this day's shift ends |
| `isFinalized` | `false` while the shift is running, `true` after it has ended |
| `holiday` | `{ "id", "name" }` when the date is a company holiday, otherwise `null` |

While a shift is running, the same fields look like this:

```json
{
  "status": "IN_PROGRESS",
  "checkInTime": "09:32",
  "checkOutAt": null,
  "checkOutTime": null,
  "lastPunchAt": "2026-12-28T08:00:00.000Z",
  "lastPunchTime": "13:30",
  "shiftEndsAt": "2026-12-28T13:00:00.000Z",
  "isFinalized": false,
  "workedMinutes": 238,
  "earlyLeaveMinutes": 0
}
```

Use `isFinalized` to decide whether a day is final. A weekly off keeps the `WEEKLY_OFF` status even while it is running.

### Punch timeline

`GET /attendance/:id` and `GET /attendance/me/:id` return the attendance object plus `punchTimeline`. List responses do not include it.

```json
"punchTimeline": [
  {
    "punchId": "uuid",
    "punchedAt": "2026-12-28T04:00:00.000Z",
    "time": "09:30",
    "type": "CHECK_IN",
    "gapMinutes": null,
    "method": "FINGERPRINT",
    "source": "SIMULATOR"
  },
  {
    "punchId": "uuid",
    "punchedAt": "2026-12-28T05:30:00.000Z",
    "time": "11:00",
    "type": "MIDDLE",
    "gapMinutes": 90,
    "method": "FINGERPRINT",
    "source": "SIMULATOR"
  },
  {
    "punchId": "uuid",
    "punchedAt": "2026-12-28T13:00:00.000Z",
    "time": "18:30",
    "type": "CHECK_OUT",
    "gapMinutes": 450,
    "method": "FINGERPRINT",
    "source": "SIMULATOR"
  }
]
```

- Entries are in time order. A day without punches returns `[]`.
- `type` is `CHECK_IN`, `MIDDLE`, `LATEST`, or `CHECK_OUT`.
- The last punch is `LATEST` while the shift is running and `CHECK_OUT` after the shift ends. A repeat punch within one minute of check-in stays `MIDDLE`.
- `gapMinutes` is the time since the previous punch. It is `null` for the first punch.
- Middle punches are for display only. They do not change `workedMinutes` or `status`.

### Summary

`GET /attendance/summary?month=2026-12`

| Query | Rule | Default |
|---|---|---|
| `month` | `YYYY-MM` | Current month |
| `from`, `to` | Send both, instead of `month`. At most 93 days | - |
| `employeeId` | UUID | All |
| `departmentId` | UUID | All |
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |

Only employees with attendance records in the range are listed.

```json
{
  "employee": { "id": "employee-uuid", "employeeCode": "EMP-001", "fullName": "Rahul Sharma" },
  "counts": {
    "PRESENT": 20,
    "HALF_DAY": 1,
    "SHORT_DAY": 0,
    "ABSENT": 1,
    "WEEKLY_OFF": 4,
    "MISSING_PUNCH": 1,
    "IN_PROGRESS": 1,
    "LEAVE": 1,
    "HOLIDAY": 0
  },
  "totalDays": 28,
  "finalizedDays": 27,
  "pendingDays": 1,
  "presentDays": 20.5,
  "lateDays": 3,
  "weeklyOffWorkedDays": 0,
  "holidayDays": 0,
  "holidayWorkedDays": 0,
  "leaveDays": 1,
  "workedMinutes": 9800,
  "lateMinutes": 45,
  "earlyLeaveMinutes": 240
}
```

`employee` has the same fields as in the attendance object. `presentDays` counts each `HALF_DAY` as 0.5 and each `SHORT_DAY` as the company's `attendanceShortDayCredit` (default 0.75). `leaveDays` counts `LEAVE` days. `holidayDays` counts `HOLIDAY` days. `leaveRequestId` and `leaveDayPart` are set when an approved leave covers that date.

`counts` and `totalDays` include every day. `workedMinutes`, `lateMinutes`, `earlyLeaveMinutes`, `lateDays`, `weeklyOffWorkedDays`, and `holidayWorkedDays` include only finalized days. `pendingDays` is the number of days still running.

### Own attendance

Any logged-in user linked to an employee can call these.

| Method | URL | Query |
|---|---|---|
| GET | `/attendance/me` | Same as the list, without `employeeId` and `departmentId` |
| GET | `/attendance/me/summary` | `month`, or `from` and `to` |
| GET | `/attendance/me/:id` | None |

`/attendance/me/summary` returns one summary object with `from` and `to` added. It returns zero totals when there are no records. `/attendance/me/:id` takes an `id` from `/attendance/me` and returns `404` for another employee's record. All three return `404` when the login is not linked to an employee.

Ignored punches are left out of attendance calculation and the punch timeline. They still appear in `/punches`.

## Punch corrections

A recorded punch is never edited or deleted. ADMIN and HR correct attendance by adding a missing punch, ignoring a wrong punch, or restoring an ignored punch. Each action stores a reason and recalculates that day's attendance immediately.

MANAGER can read corrections for their own team. An employee can read only their own corrections. Only ADMIN and HR can create them.

### Add a missing punch

`POST /corrections/add`

```json
{
  "employeeId": "employee-uuid",
  "punchedAt": "2026-12-28T18:30:00+05:30",
  "reason": "Forgot checkout punch"
}
```

| Field | Required | Rule |
|---|---|---|
| `employeeId` | Yes | UUID |
| `punchedAt` | Yes | ISO datetime with timezone. Cannot be in the future |
| `reason` | Yes | 5-500 characters |

The added punch uses `method` `MANUAL` and `source` `MANUAL`. Shift date follows the same night-shift rule as `/punches`. Success: `201`.

### Ignore a punch

`POST /corrections/ignore`

```json
{
  "punchId": "punch-uuid",
  "reason": "Test punch recorded by mistake"
}
```

The punch stays in the database with `isIgnored: true`. Attendance no longer counts it. Success: `201`. Ignoring an already ignored punch returns `409`.

### Restore a punch

`POST /corrections/restore`

```json
{
  "punchId": "punch-uuid",
  "reason": "Punch was valid after all"
}
```

Only an ignored punch can be restored. Success: `201`. Restoring a punch that is not ignored returns `409`.

To undo an added punch, ignore it. Do not delete it.

### List

`GET /corrections`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `employeeId` | UUID | All |
| `punchId` | UUID | All |
| `type` | `ADD`, `IGNORE`, `RESTORE` | All |
| `from` | `YYYY-MM-DD`, shift date | - |
| `to` | `YYYY-MM-DD`, shift date | - |
| `sortBy` | `createdAt`, `shiftDate` | `createdAt` |
| `sortOrder` | `asc` or `desc` | `desc` |

### Get one

`GET /corrections/:id`

### Correction object

```json
{
  "id": "uuid",
  "type": "ADD",
  "employeeId": "employee-uuid",
  "punchId": "punch-uuid",
  "shiftDate": "2026-12-28",
  "reason": "Forgot checkout punch",
  "previousStatus": "MISSING_PUNCH",
  "newStatus": "PRESENT",
  "previousPunchCount": 1,
  "newPunchCount": 2,
  "previousWorkedMinutes": 0,
  "newWorkedMinutes": 480,
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true
  },
  "punch": {},
  "createdBy": {
    "id": "user-uuid",
    "email": "hr@teamcentro.local",
    "firstName": "HR",
    "lastName": "User",
    "fullName": "HR User"
  },
  "createdAt": "2026-12-28T14:00:00.000Z"
}
```

`punch` is the same object as `GET /punches/:id`. `previousStatus` is `null` when that day had no attendance record yet.

### Own corrections

Any logged-in user linked to an employee can call these.

| Method | URL | Query |
|---|---|---|
| GET | `/corrections/me` | Same as the list, without `employeeId` and `punchId` |
| GET | `/corrections/me/:id` | None |

`/corrections/me/:id` returns `404` for another employee's correction. Both return `404` when the login is not linked to an employee.

## Leaves

Leave types `CL`, `SL`, and `EL` are paid. `LWP` is unpaid. Paid leave uses a yearly balance. `available = allocated - used - pending`.

A pending request holds `pending` days. It does not change attendance. Approval moves those days to `used` and recalculates attendance up to today. Rejection or cancellation of a pending request releases `pending`. Cancellation of an approved request returns `used` and recalculates attendance again.

Weekly offs and company holidays inside the range are not charged. Every date in the range still needs a shift. A request can cover at most 31 calendar days and cannot cross a calendar year.

Day parts:

| `dayPart` | Charge | Who can use it |
|---|---|---|
| `FULL` | 1 per working day | Any active leave type |
| `FIRST_HALF` or `SECOND_HALF` | `leaveHalfDayCharge`, default 0.5 | Company `leaveHalfDayEnabled` and leave type `allowHalfDay` |
| `SHORT` | `leaveShortCharge`, default 0.25 | Company `leaveShortEnabled` and leave type `allowShortLeave` |
| `HOURLY` | `hours` / scheduled hours of that shift, rounded to 2 decimals | Company `leaveHourlyEnabled`, leave type `allowHourlyLeave`, and `hours` up to `leaveHourlyMaxHours` |

Half-day, short, and hourly leave are allowed only on one working day. `FIRST_HALF` and `SECOND_HALF` can both exist on the same date. `SHORT` and `HOURLY` cannot share a date with any other pending or approved leave. A full-day request overlaps any other leave. Disabled day parts return `409`. Seeded `CL` allows short and hourly leave. `SL`, `EL`, and `LWP` do not.

Example: an 09:30-18:30 shift with a 60 minute break has 8 scheduled hours. `HOURLY` leave of 2 hours charges `0.25` day. `SHORT` leave charges `0.25` day.

Nobody can approve or reject their own request. A manager can decide only a direct report. An employee can cancel only their own pending request. `ADMIN` and `HR` can cancel pending or approved leave.

Every leaves call needs `Authorization: Bearer <accessToken>`. Query strings belong on GET. JSON bodies belong on POST and PUT.

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/leaves/types` | Any login | Optional query: `page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder` |
| POST | `/leaves/types` | ADMIN, HR | Body: `name`, `code`, optional `description`, `isPaid`, `allowHalfDay`, `allowShortLeave`, `allowHourlyLeave` |
| GET | `/leaves/types/:id` | Any login | Path id only |
| PATCH | `/leaves/types/:id` | ADMIN, HR | Body: any of `name`, `code`, `description`, `isPaid`, `allowHalfDay`, `allowShortLeave`, `allowHourlyLeave`, `isActive` |
| DELETE | `/leaves/types/:id` | ADMIN, HR | No body |
| GET | `/leaves/balances` | ADMIN, HR, MANAGER | Required query: `employeeId`, `year` |
| PUT | `/leaves/balances` | ADMIN, HR | Body: `employeeId`, `leaveTypeId`, `year`, `allocated` |
| GET | `/leaves/me/balances` | Linked employee | Required query: `year` |
| POST | `/leaves` | ADMIN, HR | Body: `employeeId`, `leaveTypeId`, `from`, `to`, `reason`, optional `dayPart`, and `hours` when `dayPart` is `HOURLY` |
| POST | `/leaves/me` | Linked employee | Body: `leaveTypeId`, `from`, `to`, `reason`, optional `dayPart`, and `hours` when `dayPart` is `HOURLY` |
| GET | `/leaves` | ADMIN, HR, MANAGER | Optional query: `employeeId`, `departmentId`, `leaveTypeId`, `status`, `from`, `to` |
| GET | `/leaves/:id` | ADMIN, HR, MANAGER | Path id only |
| POST | `/leaves/:id/approve` | ADMIN, HR, reporting MANAGER | Optional body: `note` |
| POST | `/leaves/:id/reject` | ADMIN, HR, reporting MANAGER | Required body: `note` |
| POST | `/leaves/:id/cancel` | ADMIN, HR | No body |
| GET | `/leaves/me` | Linked employee | Optional query: `leaveTypeId`, `status`, `from`, `to` |
| GET | `/leaves/me/:id` | Linked employee | Path id only |
| POST | `/leaves/me/:id/cancel` | Linked employee | No body. Pending only |

`GET /leaves/balances` is a GET. Do not send a JSON body. Send both query values:

```http
GET /leaves/balances?employeeId=<employee-id>&year=2026
```

If `employeeId` or `year` is missing, the API returns `422`:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": {
    "formErrors": [],
    "fieldErrors": {
      "employeeId": ["This field is required"],
      "year": ["Invalid input: expected number, received NaN"]
    }
  }
}
```

### Leave types

Any login can list and read types.

`GET /leaves/types`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `search` | Name or code | All |
| `isActive` | `true` or `false` | All |
| `sortBy` | `name`, `code`, `createdAt`, `updatedAt` | `name` |
| `sortOrder` | `asc` or `desc` | `asc` |

```json
{
  "id": "leave-type-uuid",
  "name": "Casual Leave",
  "code": "CL",
  "description": "Short personal leave",
  "isPaid": true,
  "allowHalfDay": true,
  "allowShortLeave": true,
  "allowHourlyLeave": true,
  "isActive": true,
  "createdAt": "2026-12-29T08:00:00.000Z",
  "updatedAt": "2026-12-29T08:00:00.000Z"
}
```

`POST /leaves/types` is `ADMIN` and `HR` only.

```json
{
  "name": "Compensatory Off",
  "code": "CO",
  "description": "Off against extra work",
  "isPaid": true,
  "allowHalfDay": false,
  "allowShortLeave": false,
  "allowHourlyLeave": false
}
```

`name` is 2-80 characters. `code` is 2-50 characters, starts with a letter, and uses `A-Z`, `0-9`, and `_`. Duplicate name or code returns `409`.

`PATCH /leaves/types/:id` is `ADMIN` and `HR` only. It accepts the same fields plus `isActive: true` to reactivate.

```json
{
  "name": "Comp Off",
  "description": "Updated description"
}
```

`GET /leaves/types/:id` returns one type. `DELETE /leaves/types/:id` deactivates it and is `ADMIN` and `HR` only. The type stays in the database so old balances and requests remain valid. `isPaid`, `allowHalfDay`, `allowShortLeave`, and `allowHourlyLeave` cannot change after the type has a balance or request. A type with pending requests cannot be deactivated. `MANAGER` and `EMPLOYEE` receive `403` on create, update, and deactivate.

### Balances

`GET /leaves/balances?employeeId=<id>&year=2026`

`ADMIN` and `HR` can read any employee. `MANAGER` can read only their own team. The employee reads own balances from `GET /leaves/me/balances?year=2026`.

```json
{
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true,
    "department": { "id": "uuid", "name": "Sales", "code": "SALES" }
  },
  "year": 2026,
  "balances": [
    {
      "id": "balance-uuid",
      "year": 2026,
      "allocated": 12,
      "used": 1,
      "pending": 0.5,
      "available": 10.5,
      "leaveType": { "id": "uuid", "name": "Casual Leave", "code": "CL", "isPaid": true, "isActive": true }
    }
  ]
}
```

An employee with no allocation for that year returns `balances: []`.

`PUT /leaves/balances` is `ADMIN` and `HR` only.

```json
{
  "employeeId": "employee-uuid",
  "leaveTypeId": "leave-type-uuid",
  "year": 2026,
  "allocated": 12
}
```

`allocated` is 0-366 in 0.25-day steps. It cannot be lower than `used + pending`. Unpaid types and inactive types return `409`.

### Apply leave

Employee:

`POST /leaves/me`

```json
{
  "leaveTypeId": "leave-type-uuid",
  "from": "2026-12-30",
  "to": "2026-12-31",
  "dayPart": "FULL",
  "reason": "Family function at home"
}
```

`ADMIN` or `HR` applying for someone else uses `POST /leaves` with the same fields plus `employeeId`.

| Field | Required | Rule |
|---|---|---|
| `leaveTypeId` | Yes | Active leave type |
| `from` | Yes | `YYYY-MM-DD`, on or after joining |
| `to` | Yes | Same year as `from`, at most 31 calendar days |
| `dayPart` | No | `FULL`, `FIRST_HALF`, `SECOND_HALF`, `SHORT`, or `HOURLY`. Default `FULL` |
| `hours` | Only for `HOURLY` | Greater than 0, at most 12, and cannot exceed the company hourly max or that day's scheduled hours |
| `reason` | Yes | 5-500 characters |

Short leave, after the company enables it:

```json
{
  "leaveTypeId": "leave-type-uuid",
  "from": "2026-12-16",
  "to": "2026-12-16",
  "dayPart": "SHORT",
  "reason": "Bank work in the afternoon"
}
```

Hourly leave:

```json
{
  "leaveTypeId": "leave-type-uuid",
  "from": "2026-12-17",
  "to": "2026-12-17",
  "dayPart": "HOURLY",
  "hours": 2,
  "reason": "Hospital visit for two hours"
}
```

On an 8-hour scheduled day both examples charge `0.25`. The response includes `hours` for hourly leave and `null` otherwise. If short leave is still disabled, `SHORT` returns `409` `Short leave is disabled for this company`.

```json
{
  "id": "leave-request-uuid",
  "employeeId": "employee-uuid",
  "leaveTypeId": "leave-type-uuid",
  "from": "2026-12-30",
  "to": "2026-12-31",
  "dayPart": "FULL",
  "hours": null,
  "days": 2,
  "chargedDates": ["2026-12-30", "2026-12-31"],
  "reason": "Family function at home",
  "status": "PENDING",
  "decisionNote": null,
  "decidedAt": null,
  "cancelledAt": null,
  "cancellationReason": null,
  "employee": {
    "id": "employee-uuid",
    "employeeCode": "EMP-001",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "isActive": true,
    "department": { "id": "uuid", "name": "Sales", "code": "SALES" }
  },
  "leaveType": {
    "id": "leave-type-uuid",
    "name": "Casual Leave",
    "code": "CL",
    "isPaid": true,
    "allowHalfDay": true,
    "allowShortLeave": true,
    "allowHourlyLeave": true,
    "isActive": true
  },
  "createdBy": {
    "id": "user-uuid",
    "email": "rahul@teamcentro.local",
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma"
  },
  "decidedBy": null,
  "cancelledBy": null,
  "createdAt": "2026-12-29T08:10:00.000Z",
  "updatedAt": "2026-12-29T08:10:00.000Z"
}
```

`days` is the charged working days and `chargedDates` lists them. Weekly offs and holidays in the range are not counted. `cancellationReason` is filled when a new holiday cancelled the request.

### List and decide

`GET /leaves`

| Query | Rule | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1-100 | 20 |
| `employeeId` | UUID | All |
| `departmentId` | UUID | All |
| `leaveTypeId` | UUID | All |
| `status` | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED` | All |
| `from`, `to` | Requests that overlap this range | All |
| `sortBy` | `fromDate`, `toDate`, `createdAt`, `status`, `days` | `createdAt` |
| `sortOrder` | `asc` or `desc` | `desc` |

`GET /leaves/:id` returns one request. `ADMIN` and `HR` see every request. `MANAGER` sees only their own team.

`POST /leaves/:id/approve`

```json
{ "note": "Team coverage is arranged" }
```

`note` is optional, 5-500 characters when sent.

`POST /leaves/:id/reject`

```json
{ "note": "Need coverage that day" }
```

`note` is required.

`POST /leaves/:id/cancel` has no body. Only `ADMIN` and `HR` can cancel through this URL. Approved leave can be cancelled only here.

### Own leave

Any logged-in user linked to an employee can call these.

| Method | URL | Query or body |
|---|---|---|
| GET | `/leaves/me` | Same as the list, without `employeeId` and `departmentId` |
| GET | `/leaves/me/:id` | None |
| POST | `/leaves/me` | Apply own leave |
| POST | `/leaves/me/:id/cancel` | Cancel own pending request |
| GET | `/leaves/me/balances` | `year` |

`/leaves/me/:id` returns `404` for another employee's request. These return `404` when the login is not linked to an employee.

After approval, `GET /attendance` for a past or current date shows `LEAVE`, `HALF_DAY`, or `SHORT_DAY` when there is no punch. Full-day leave becomes `LEAVE`. Half-day leave becomes `HALF_DAY`. Short or hourly leave becomes `SHORT_DAY`. A future approved date is calculated when that day arrives.

## Months

A calendar month uses the company timezone. Stored status is `OPEN` or `CLOSED`. The API also returns `READY` when the month has ended and is not closed. A previous month stays writable until `ADMIN` or `HR` closes it.

`GET /months` and `GET /months/:month` need `ADMIN` or `HR`. `GET /months/status` is public.

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/months` | ADMIN, HR | Optional query: `year`, `status` (`OPEN`, `READY`, `CLOSED`) |
| GET | `/months/:month` | ADMIN, HR | Path `YYYY-MM`. No body |
| POST | `/months/:month/close` | ADMIN, HR | Optional body: `note` (5-500 characters) |
| POST | `/months/:month/reopen` | ADMIN | Required body: `reason` (5-500 characters) |

`GET /months`

```http
GET /api/v1/months?year=2026&status=READY
```

`year` defaults to the current company year. Each item has `month`, `status`, `storedStatus`, `from`, `to`, and close/reopen fields. List items do not include blockers.

`GET /months/:month`

```http
GET /api/v1/months/2026-03
```

While the month is not closed, `blockers` lists samples and full counts:

```json
{
  "month": "2026-03",
  "status": "READY",
  "storedStatus": "OPEN",
  "from": "2026-03-01",
  "to": "2026-03-31",
  "closeNote": null,
  "closedAt": null,
  "closedBy": null,
  "reopenReason": null,
  "reopenedAt": null,
  "reopenedBy": null,
  "blockers": {
    "pendingLeaves": { "count": 0, "items": [] },
    "inProgressDays": { "count": 0, "items": [] },
    "missingPunches": { "count": 1, "items": [{ "id": "uuid", "date": "2026-03-04", "employee": { "id": "uuid", "employeeCode": "EMP-001", "firstName": "Rahul", "lastName": "Sharma", "fullName": "Rahul Sharma" } }] },
    "missingShifts": { "count": 0, "items": [] }
  }
}
```

`blockers.pendingCorrectionRequests` lists pending attendance correction requests as `{ id, shiftDate, employee }`. Each blocker list returns at most 20 sample rows. Use `count` for the real total. A missing-shift blocker is an active employee who joined by month end, has punches or leave in the month, and has no shift assignment overlapping that month.

`POST /months/:month/close`

```json
{ "note": "March attendance frozen" }
```

`note` is optional. An empty body `{}` is allowed. Close is allowed only after the month has ended. The server recalculates the month, then refuses close with `409` if any blocker remains. A successful close returns `status: CLOSED` and `blockers: null`.

Close blockers:

- Pending leave that overlaps the month
- Attendance days still `IN_PROGRESS`
- Attendance days with `MISSING_PUNCH`
- Missing shift for an employee with punches or leave in the month

After close, these writes return `409` with message `Month YYYY-MM is closed`:

- Punch whose shift date is in that month
- Correction add, ignore, or restore for that month
- Leave create, approve, reject, or cancel whose dates touch that month
- `POST /attendance/calculate` for a range that touches that month

Reads stay allowed.

`POST /months/:month/reopen`

```json
{ "reason": "Checkout correction needed" }
```

Only `ADMIN` can reopen. `HR` receives `403`. After reopen the month is writable again. Payroll should later use only `CLOSED` months.

## Holidays

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/holidays` | Every company role | Optional `year`, or both `from` and `to` (at most 366 days). Default is the current year |
| GET | `/holidays/:id` | Every company role | Path id only |
| POST | `/holidays` | ADMIN, HR | `date`, `name`, optional `description` |
| PATCH | `/holidays/:id` | ADMIN, HR | Any of `date`, `name`, `description` |
| DELETE | `/holidays/:id` | ADMIN, HR | Path id only |

```json
{ "date": "2027-01-26", "name": "Republic Day", "description": "National holiday" }
```

The list is sorted by date without pagination. `meta` has `from`, `to`, and `total`. Unknown body fields return `422`.

Create, update, and delete return the holiday with an `impact` object. Reads omit `impact`.

```json
{
  "id": "holiday-uuid",
  "date": "2026-12-25",
  "weekdayName": "Friday",
  "name": "Christmas",
  "description": null,
  "createdBy": { "id": "user-uuid", "fullName": "Admin User" },
  "updatedBy": null,
  "createdAt": "2026-12-20T08:00:00.000Z",
  "updatedAt": "2026-12-20T08:00:00.000Z",
  "impact": {
    "attendanceDaysUpdated": 40,
    "leaveRequestsAdjusted": 1,
    "leaveRequestsCancelled": 0,
    "leaveChanges": [
      {
        "leaveRequestId": "uuid",
        "employeeId": "uuid",
        "employeeCode": "EMP-001",
        "employeeName": "Rahul Sharma",
        "leaveTypeCode": "CL",
        "from": "2026-12-24",
        "to": "2026-12-26",
        "previousStatus": "APPROVED",
        "status": "APPROVED",
        "previousDays": 3,
        "days": 2,
        "balanceChange": 1
      }
    ]
  }
}
```

`balanceChange` is positive when days return to the balance and negative when days are charged.

### Holiday rules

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
- A duplicate date returns `409` with `details.holidayId`. Leave conflicts return `details.leaveRequests` with up to 20 affected requests.

## Settings

`attendanceSelfCheckInEnabled` (default `false`) lets employees check in and out themselves.

Each company has its own settings. `TEAMCENTRO` and a newly created company start with the same defaults. Changing settings does not rewrite a `CLOSED` month. The next attendance calculation on an open month uses the new attendance, leave, and timezone rules.

`GET /settings/status` is public.

Every other settings call needs `Authorization: Bearer <accessToken>` and a company login.

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/settings/status` | Public | None |
| GET | `/settings` | Any company login | None |
| PATCH | `/settings` | ADMIN, HR | Body: any of the settings fields listed below |

`GET /settings`

No query or body.

```json
{
  "success": true,
  "message": "Company settings fetched successfully",
  "data": {
    "id": "uuid",
    "timezone": "Asia/Kolkata",
    "attendanceFullDayPercent": 75,
    "attendanceHalfDayPercent": 40,
    "attendanceShortDayEnabled": false,
    "attendanceShortDayPercent": 25,
    "attendanceShortDayCredit": 0.75,
    "attendanceBreakRule": "HALF_SHIFT",
    "attendanceRepeatPunchMinutes": 1,
    "attendanceSinglePunchStatus": "MISSING_PUNCH",
    "leaveHalfDayEnabled": true,
    "leaveShortEnabled": false,
    "leaveHourlyEnabled": false,
    "leaveHalfDayCharge": 0.5,
    "leaveShortCharge": 0.25,
    "leaveHourlyMaxHours": 4,
    "payrollDayBasis": "CALENDAR",
    "createdAt": "2026-12-30T05:30:00.000Z",
    "updatedAt": "2026-12-30T05:30:00.000Z"
  }
}
```

`PATCH /settings`

Example: enable short-day attendance and short or hourly leave.

```json
{
  "attendanceShortDayEnabled": true,
  "attendanceShortDayPercent": 25,
  "attendanceShortDayCredit": 0.75,
  "leaveShortEnabled": true,
  "leaveHourlyEnabled": true,
  "leaveShortCharge": 0.25,
  "leaveHourlyMaxHours": 4
}
```

Example: keep the old full-day and half-day cut-offs and change timezone or payroll basis.

```json
{
  "timezone": "Asia/Kolkata",
  "attendanceFullDayPercent": 80,
  "attendanceHalfDayPercent": 50,
  "leaveHalfDayEnabled": true,
  "payrollDayBasis": "WORKING"
}
```

If you lower `attendanceHalfDayPercent` below the current short-day percent, send the new short-day percent in the same request. Example: `{ "attendanceHalfDayPercent": 20, "attendanceShortDayPercent": 10 }`.

No query. Send at least one field.

| Field | Rule |
|---|---|
| `timezone` | Valid IANA timezone. Used for punches, today, attendance, and month dates |
| `attendanceFullDayPercent` | Whole number 1-100. Must stay above the half-day percent |
| `attendanceHalfDayPercent` | Whole number 1-100. Must stay below the full-day percent and above the short-day percent |
| `attendanceShortDayEnabled` | `true` or `false`. Default `false`. When `false`, days below the half-day percent stay `ABSENT` |
| `attendanceShortDayPercent` | Whole number 1-100. Must stay below the half-day percent. Default 25 |
| `attendanceShortDayCredit` | 0.25 to 1 in 0.25 steps. Used in `presentDays`. Default 0.75 |
| `attendanceBreakRule` | `HALF_SHIFT`, `ALWAYS`, or `NEVER`. Default `HALF_SHIFT` |
| `attendanceRepeatPunchMinutes` | Whole number 0-15. Default 1 |
| `attendanceSinglePunchStatus` | `MISSING_PUNCH`, `ABSENT`, or `HALF_DAY`. Default `MISSING_PUNCH` |
| `leaveHalfDayEnabled` | `true` or `false`. When `false`, half-day leave is rejected even if the leave type allows it |
| `leaveShortEnabled` | `true` or `false`. Default `false`. When `false`, `SHORT` leave returns `409` |
| `leaveHourlyEnabled` | `true` or `false`. Default `false`. When `false`, `HOURLY` leave returns `409` |
| `leaveHalfDayCharge` | 0.25 to 1 in 0.25 steps. Default 0.5 |
| `leaveShortCharge` | 0.25 to 1 in 0.25 steps. Cannot be more than the half-day charge. Default 0.25 |
| `leaveHourlyMaxHours` | Greater than 0 and at most 12. Default 4 |
| `payrollDayBasis` | `CALENDAR` or `WORKING`. Stored now for later payroll. Payroll is not started in this slice |

`PLATFORM_ADMIN` receives `403` on `/settings`. `MANAGER`, `TEAM_LEAD`, and `EMPLOYEE` can read settings and receive `403` on `PATCH`. Another company's settings are never returned; each login reads only its own row.

Default values for a new company come from `ATTENDANCE_FULL_DAY_PERCENT` and `ATTENDANCE_HALF_DAY_PERCENT` when those env values are set. After the company exists, attendance uses the saved company rules, not the env values. Short-day, short-leave, and hourly-leave switches stay off until the company turns them on.

## Tasks

Tasks are company work items. A project is a named team: one manager, optional team leads, and members. Each member sits under a team lead or directly under the manager, and one project can mix both. A project is optional on a task. Without a project, `ADMIN` and `HR` can assign anyone, `MANAGER` can assign direct reports, and `TEAM_LEAD` can only create a personal task. One task can have many assignees, and each assignee keeps their own status and percent. `GET /tasks/status` is public. Every other tasks call needs `Authorization: Bearer <accessToken>` and a company login.

HR reporting and project work are separate:

- Attendance, leave, and payroll use `reportingManagerId`. The reporting manager must have the `MANAGER` login when that person has a login. A typical chain is Employee → `MANAGER`.
- `TEAM_LEAD` is a project role. It assigns members on projects it leads. It does not get manager leave, attendance, employee, or punch authority.
- The same employee or team lead can belong to many projects. On one project, a person is the manager, a lead, or a member, not more than one of those.

### Who can see and assign

| Role | See | Assign |
|---|---|---|
| ADMIN, HR | Every task in the company | Anyone in the company, a project team, or a department |
| MANAGER | Own tasks, assigned tasks, and tasks on projects they manage | Themselves and people on a project they manage. Without a project: themselves and their direct reports |
| TEAM_LEAD | Own tasks, assigned tasks, and tasks on projects they lead or belong to | Themselves and members under them on that project |
| EMPLOYEE | Personal tasks, assigned tasks, and tasks on projects they belong to | Only themselves |

Another manager cannot see a different manager's project or tasks. A hidden task or project id returns `404`, including an id from another company. Department assign is only for `ADMIN` and `HR`. An employee can create a personal task and cannot assign anyone else.

`GET /tasks/assignees` returns the people the login is allowed to assign. Pass `projectId` to get that project's assign list. Without `projectId` it returns the list for a non-project task: every active employee for ADMIN and HR, the manager followed by their active direct reports for MANAGER, and only themselves for TEAM_LEAD and EMPLOYEE. Use that list on the assign form.

Statuses are `TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, and `CANCELLED`. The task status is derived from the assignees. If any assignee is `BLOCKED`, the task is `BLOCKED`. If every assignee is `DONE`, the task is `DONE`. `progressPercent` on the task is the average of assignee percents. Proof links are allowed only while that assignee, or the task, is `IN_PROGRESS`, `BLOCKED`, or `DONE`. Proof URLs must be `http` or `https`.

### Endpoints

| Method | URL | Who | Query or body |
|---|---|---|---|
| GET | `/tasks/status` | Public | None |
| GET | `/tasks/projects` | Company login | Optional: `page`, `pageSize`, `search`, `isActive`, `sortBy`, `sortOrder`. Non-admin logins see only projects they belong to |
| POST | `/tasks/projects` | ADMIN, HR, MANAGER | Body: `name`, optional `description`. ADMIN or HR must send `managerEmployeeId`. A manager creates the project for themselves |
| POST | `/tasks/projects/:id/leads` | ADMIN, HR, or the project manager | Body: `employeeId`. The employee must have `TEAM_LEAD` and report to the project manager |
| DELETE | `/tasks/projects/:id/leads/:employeeId` | ADMIN, HR, or the project manager | Path: project id and team lead employee id. That lead's members stay on the project and move directly under the manager |
| POST | `/tasks/projects/:id/members` | ADMIN, HR, or the project manager | Body: either `employeeId` or `employeeIds`, and optional `leadEmployeeId`. Omit `leadEmployeeId` or send `null` to place members directly under the manager. `employeeIds` adds 1-50 unique employees in one request. The whole request fails if any employee is invalid |
| PATCH | `/tasks/projects/:id/members/:employeeId` | ADMIN, HR, or the project manager | Body: `leadEmployeeId` (required). A lead id moves the member under that lead; `null` moves them directly under the manager |
| DELETE | `/tasks/projects/:id/members/:employeeId` | ADMIN, HR, or the project manager | Path: project id and member employee id |
| GET | `/tasks/projects/:id` | Company login who belongs to the project, or ADMIN/HR | Path: project id |
| PATCH | `/tasks/projects/:id` | ADMIN, HR, or the project manager | Body: any of `name`, `description`, `isActive`. Only ADMIN or HR can send `managerEmployeeId` |
| DELETE | `/tasks/projects/:id` | ADMIN, HR, or the project manager | Path: project id. Deactivates the project |
| GET | `/tasks/assignees` | Company login | Optional: `projectId` |
| GET | `/tasks/me` | Linked employee | Same filters as `GET /tasks` |
| GET | `/tasks/team` | ADMIN, HR, MANAGER, TEAM_LEAD | Same filters as `GET /tasks` |
| POST | `/tasks` | Company login | Body: `title`, optional description, project, dates, priority, and assignment fields |
| GET | `/tasks` | Company login | Optional: `page`, `pageSize`, `search`, `status`, `priority`, `assigneeId`, `projectId`, `departmentId`, `dueFrom`, `dueTo`, `overdue`, `sortBy`, `sortOrder` |
| GET | `/tasks/:id` | Company login who can see the task | Path: task id |
| PATCH | `/tasks/:id` | ADMIN, HR, creator, or the project manager | Body: any of `title`, `description`, `projectId`, `priority`, `startDate`, `dueDate` |
| POST | `/tasks/:id/cancel` | Same as update, or the personal-task creator | Path: task id |
| PATCH | `/tasks/:id/progress` | The logged-in assignee | Body: `status` and/or `progressPercent` |
| POST | `/tasks/:id/assignees` | Same as update | Body: `employeeId` |
| DELETE | `/tasks/:id/assignees/:employeeId` | Same as update | Path: task id and employee id |
| POST | `/tasks/:id/checklist` | Assignee, creator, ADMIN, or HR | Body: `title` |
| PATCH | `/tasks/:id/checklist/:itemId` | Same as checklist create | Body: `title` and/or `isDone` |
| POST | `/tasks/:id/comments` | Anyone who can see the task | Body: `body` |
| POST | `/tasks/:id/proofs` | Assignee, creator, ADMIN, or HR | Body: `url`, optional `label` |
| DELETE | `/tasks/:id/proofs/:proofId` | Proof creator, or someone who can update the task | Path: task id and proof id |
| GET | `/tasks/:id/activity` | Anyone who can see the task | Path: task id |

Create assignment fields:

| Field | Rule |
|---|---|
| `assignScope` | `PERSONAL`, `USERS`, `TEAM`, or `DEPARTMENT`. Omit it and send `assigneeIds` to use `USERS`. Omit both for a personal task |
| `assigneeIds` | Required for `USERS`. 1-50 unique employee ids. Each id must be in the caller's assign scope |
| `departmentId` | Required for `DEPARTMENT`. Only ADMIN or HR |
| `projectId` | Optional. Required when a team lead assigns other people, and when ADMIN or HR uses `TEAM`. Omit it or send `null` for a non-project task. Must be an active project the caller can use |
| `startDate`, `dueDate` | Optional `YYYY-MM-DD`. `dueDate` cannot be before `startDate` |
| `priority` | `LOW`, `MEDIUM`, `HIGH`, or `URGENT`. Default `MEDIUM` |

### Create a personal task

`POST /tasks`

```json
{
  "title": "Prepare weekly notes",
  "assignScope": "PERSONAL",
  "dueDate": "2026-12-31"
}
```

Success: `201`. The task is assigned to the logged-in employee.

### Assign work without a project

The frontend can show a "Project related task" toggle, on by default, for ADMIN, HR, and MANAGER. When it is on, require a project. When it is off, omit `projectId`. Do not offer this for TEAM_LEAD.

One or several direct reports, as a manager:

```json
{
  "title": "Update timesheets",
  "assignScope": "USERS",
  "assigneeIds": ["employee-uuid-1", "employee-uuid-2"]
}
```

All active direct reports, as a manager. Do not send `assigneeIds`:

```json
{
  "title": "Attend the monthly review",
  "assignScope": "TEAM"
}
```

- `TEAM` assigns up to 50 people and does not include the manager. `USERS` may include the manager.
- `POST /tasks/:id/assignees` follows the same rule. If a manager adds someone to their own non-project personal task, its `assignScope` becomes `USERS`.
- Only the creator, the assignees, ADMIN, and HR see a non-project task.
- `PATCH /tasks/:id` with a `projectId` moves the task onto a project. Every assignee must be on that project and assignable by the caller. A manager who created a project task can send `projectId: null` to take it off the project when every assignee reports to them or is the manager.

### Create a project, add the team, then assign work

The team lead and members must report to the project manager for HR. Create their employee records with that `reportingManagerId`, then give the lead a `TEAM_LEAD` login.

`POST /tasks/projects`

```json
{
  "name": "Client demo",
  "description": "December client work"
}
```

A manager login can omit `managerEmployeeId`. ADMIN or HR must send it.

Optional. `POST /tasks/projects/:id/leads`

```json
{
  "employeeId": "team-lead-uuid"
}
```

`POST /tasks/projects/:id/members`

One employee:

```json
{
  "employeeId": "employee-uuid",
  "leadEmployeeId": "team-lead-uuid"
}
```

Several employees under the same team lead:

```json
{
  "employeeIds": ["employee-uuid-1", "employee-uuid-2", "employee-uuid-3"],
  "leadEmployeeId": "team-lead-uuid"
}
```

Send `employeeId` or `employeeIds`, not both. `employeeIds` accepts 1-50 unique employee ids. If any id is missing, inactive, already on the project, or does not report to the project manager, the request fails and no member from that request is added.

Members directly under the manager, with no team lead:

```json
{
  "employeeIds": ["employee-uuid-1", "employee-uuid-2"]
}
```

In the project response these members have `"lead": null`. Show them in their own group under the manager. Later, add a lead and move a member with `PATCH /tasks/projects/:id/members/:employeeId` and `{ "leadEmployeeId": "team-lead-uuid" }`. Send `{ "leadEmployeeId": null }` to move them back. Removing a lead moves that lead's members under the manager in the same step. Existing task assignments do not change.

`POST /tasks`

```json
{
  "title": "Prepare client demo",
  "projectId": "project-uuid",
  "assignScope": "USERS",
  "assigneeIds": ["team-lead-uuid", "employee-uuid", "peer-uuid"],
  "priority": "HIGH",
  "dueDate": "2026-12-31"
}
```

A manager can put the team lead and the members on the same task and then read each person's progress from `GET /tasks/:id`. A team lead can assign only members under them on that project.

### Assign a team or a department

Team on a project, for a manager or team lead. `projectId` is required for a team lead:

```json
{
  "title": "Close this week's follow-ups",
  "projectId": "project-uuid",
  "assignScope": "TEAM"
}
```

A manager's team on that project is the project team leads and all members, including members without a lead. A team lead's team is the members under them on that project.

Department, ADMIN or HR only:

```json
{
  "title": "Read the leave policy",
  "assignScope": "DEPARTMENT",
  "departmentId": "department-uuid"
}
```

A manager, team lead, or employee who sends `DEPARTMENT` receives `403`.

### Update own progress and add a proof

`PATCH /tasks/:id/progress`

```json
{
  "status": "IN_PROGRESS",
  "progressPercent": 40
}
```

Only an assignee can call this. `DONE` stores 100. `TODO` stores 0. Send `progressPercent` alone to move a `TODO` assignee into `IN_PROGRESS`.

`POST /tasks/:id/proofs`

```json
{
  "url": "https://drive.google.com/file/d/demo",
  "label": "Draft deck"
}
```

`javascript:` and other non-http links return `422`. A proof on a `TODO` task returns `409`.

### Checklist, comment, and cancel

`POST /tasks/:id/checklist`

```json
{ "title": "Collect numbers" }
```

`PATCH /tasks/:id/checklist/:itemId`

```json
{ "isDone": true }
```

`POST /tasks/:id/comments`

```json
{ "body": "Need the latest figures today" }
```

`POST /tasks/:id/cancel` has no body. A cancelled task cannot take progress, checklist, comments, proofs, or assignee changes.

### Example task response

```json
{
  "success": true,
  "message": "Task fetched successfully",
  "data": {
    "id": "task-uuid",
    "title": "Prepare client demo",
    "description": null,
    "status": "IN_PROGRESS",
    "priority": "HIGH",
    "assignScope": "USERS",
    "startDate": null,
    "dueDate": "2026-12-31",
    "overdue": false,
    "progressPercent": 13,
    "project": { "id": "project-uuid", "name": "Client demo", "isActive": true },
    "assignees": [
      {
        "id": "assignee-uuid",
        "status": "IN_PROGRESS",
        "progressPercent": 40,
        "employee": {
          "id": "employee-uuid",
          "employeeCode": "EMP-014",
          "firstName": "Ravi",
          "lastName": "Sharma",
          "fullName": "Ravi Sharma"
        }
      }
    ],
    "checklistItems": [{ "id": "item-uuid", "title": "Collect numbers", "isDone": true, "sortOrder": 0 }],
    "comments": [{ "id": "comment-uuid", "body": "Need the latest figures today" }],
    "proofs": [{ "id": "proof-uuid", "url": "https://drive.google.com/file/d/demo", "label": "Draft deck" }]
  }
}
```

List calls return the same task shape without checklist, comments, or proofs, plus `meta`.

## Forgot password

Both calls are public. The frontend needs a `/reset-password` page that reads `token` from the query string. Remove the token from the address bar after reading it and set `Referrer-Policy: no-referrer`.

`POST /auth/forgot-password`

```json
{ "companyCode": "ACME", "email": "jane@acme.com" }
```

`companyCode` follows the login rules. Every valid request returns `200` with `data: null` and the message `If an account matches these details, a password reset link has been sent.` The response never reveals whether the account exists.

- The email link is `<APP_URL>/reset-password?token=<token>`. It works once and expires after 30 minutes.
- A new link replaces older ones. Each account gets at most one link per minute and five per hour. Extra requests are dropped silently.
- More than 10 requests per IP in 15 minutes returns `429`.

`POST /auth/reset-password`

```json
{ "token": "<token from the link>", "newPassword": "NewPass@123" }
```

`newPassword` needs 8-72 characters with an uppercase letter, a lowercase letter, and a digit. Success is `200` with `data: null`. Every session of that user ends, any lockout or temporary-password state is cleared, and the user signs in again.

| Status | Meaning |
|---|---|
| `400` with code `INVALID_RESET_TOKEN` | The link is unknown, expired, used, or replaced, or the account's password, email, or active state changed. Ask for a new link |
| `422` | Missing field or weak password. The link stays valid |
| `429` | More than 20 requests per IP in 15 minutes |

## My profile and employee import

### My profile

`GET /employees/me` returns the caller's own employee record in the same shape as `GET /employees/:id`. Any company login can call it. It is read-only. A login without an active linked employee receives `404`.

### Employee import

ADMIN and HR only. Import creates employee records. It does not update existing employees, assign shifts, or create logins.

`GET /employees/import/template?format=xlsx` downloads a template. `format` is `xlsx` (default) or `csv`. Replace the example row before uploading.

`POST /employees/import?dryRun=true` checks the file without saving. `POST /employees/import` saves it. Send `multipart/form-data` with one file in the `file` field.

Columns: `employeeCode`, `firstName`, `lastName`, `email`, `phone`, `departmentCode`, `designationCode`, `reportingManagerCode`, `dateOfJoining`, `employmentType`.

- `phone` and `reportingManagerCode` are optional. Values follow the `POST /employees` rules.
- `.xlsx` or UTF-8 `.csv`, up to 2 MB and 500 rows. Only the first visible worksheet is read. Blank rows are skipped.
- Headers ignore case and spaces. Common names such as `Emp Code`, `DOJ`, and `Mobile` work. Unknown or repeated columns are rejected.
- `dateOfJoining` is `YYYY-MM-DD` or an Excel date. `employmentType` accepts `FULL_TIME`, `PART_TIME`, `CONTRACT`, `INTERN`.
- Departments and designations must be active. The manager can be an existing employee or another row in the same file.

The import saves every row or none.

```json
{
  "dryRun": true,
  "valid": false,
  "totalRows": 2,
  "validRows": 1,
  "invalidRows": 1,
  "errorCount": 1,
  "importedCount": 0,
  "errors": [{ "row": 3, "field": "departmentCode", "message": "Cannot assign an inactive department" }],
  "employees": []
}
```

- Dry run: `200` with this object in `data`.
- Saved: `201`. `employees` lists `{ row, id, employeeCode, fullName, email }`.
- Row errors on save: `422` with the same counts and `errors` in `details`. `field` is `null` for a whole-row problem.
- `400` missing or corrupt file, `409` data changed while saving, `413` file too large, `415` unsupported file type, `422` bad headers, no rows, or too many rows. File errors use code `FILE_UPLOAD_ERROR`.

## Self check-in

ADMIN or HR turns it on with `PATCH /settings` and `{ "attendanceSelfCheckInEnabled": true }`. It is off by default. There is no location check.

| Method | URL | Purpose |
|---|---|---|
| GET | `/punches/me/today` | Current state and the next allowed action |
| POST | `/punches/me` | Check in or out |
| GET | `/punches/me` | Own punch history. Same filters as `GET /punches` except employee filters |

```json
{ "action": "CHECK_IN", "source": "WEB" }
```

`action` is `CHECK_IN` or `CHECK_OUT`. `source` is `WEB` or `MOBILE`. The server sets the time, so do not send `punchedAt`. Success is `201` with a punch whose `method` is `SELF`.

`GET /punches/me/today` returns:

```json
{
  "enabled": true,
  "serverTime": "2026-12-28T06:00:00.000Z",
  "shiftDate": "2026-12-28",
  "shift": { "id": "uuid", "name": "General", "code": "GEN", "startTime": "09:30", "endTime": "18:30", "crossesMidnight": false },
  "state": "CHECKED_IN",
  "nextAction": "CHECK_OUT",
  "blockedReason": null,
  "checkInAt": "2026-12-28T04:00:00.000Z",
  "checkOutAt": null,
  "checkOutAvailableAt": "2026-12-28T04:01:00.000Z",
  "punches": []
}
```

- `state`: `NOT_CHECKED_IN`, `CHECKED_IN`, `CHECKED_OUT`. `nextAction`: `CHECK_IN`, `CHECK_OUT`, or `null`.
- `blockedReason`: `null`, `DISABLED`, `EMPLOYEE_INACTIVE`, `NO_SHIFT`, `BEFORE_JOINING`, `MONTH_CLOSED`.
- Check-in is allowed once per shift day. Check-out needs an earlier punch and must wait at least the repeat-punch gap (minimum 1 minute).
- A later `CHECK_OUT` moves the check-out forward. Offer it whenever `checkOutAvailableAt` is set.
- A night-shift check-out after midnight counts for the day the shift started.

Errors: `403` disabled, `404` no linked employee, `409` already checked in, not checked in, too soon (`details.availableAt`), window closed, no shift, or closed month, `422` invalid or extra field.

## Attendance correction requests

An employee asks for a missing check-in, check-out, or both. Approval adds the punches and recalculates attendance in one step.

| Method | URL | Who |
|---|---|---|
| POST, GET | `/corrections/requests/me` | Linked employee |
| GET | `/corrections/requests/me/:id` | Linked employee |
| POST | `/corrections/requests/me/:id/cancel` | Owner, while `PENDING` |
| GET | `/corrections/requests`, `/corrections/requests/:id` | ADMIN, HR, MANAGER (own team) |
| POST | `/corrections/requests/:id/approve` | ADMIN, HR, or the direct manager. Optional `note` |
| POST | `/corrections/requests/:id/reject` | Same. `note` required |

```json
{
  "shiftDate": "2026-12-28",
  "checkInAt": "2026-12-28T09:30:00+05:30",
  "checkOutAt": "2026-12-28T18:30:00+05:30",
  "reason": "The biometric terminal was offline"
}
```

- Send at least one time, with a timezone offset. Times must be in the past and belong to `shiftDate`.
- `reason` and `note` are 5-500 characters.
- One pending request per date and at most 10 pending per employee.
- Nobody decides their own request. Only `PENDING` requests can change.
- Pending requests block month close under `blockers.pendingCorrectionRequests`.
- List filters: `page`, `pageSize`, `status`, `from`, `to`, `sortBy` (`createdAt`, `shiftDate`), `sortOrder`. The approver list also takes `employeeId` and `departmentId`.

Response fields: `id`, `employeeId`, `shiftDate`, `checkInAt`, `checkOutAt`, `reason`, `status` (`PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`), `decisionNote`, `decidedAt`, `cancelledAt`, `correctionIds`, `employee`, `createdBy`, `decidedBy`, `createdAt`, `updatedAt`.

Errors: `403` not allowed or own request, `404` missing or outside the team, `409` rule conflict or already decided (`details.field` may name the time), `422` invalid input.

## Dashboard

`GET /dashboard` works for every company login and uses the company timezone.

- `date`, `timezone`, `role`, `unreadNotifications`, `upcomingHolidays` (next 5).
- `me`, or `null` without a linked employee: `employee`, `todayAttendance`, `monthAttendance`, `leaveBalances`, `tasks` (`open`, `overdue`, `dueToday`, `byStatus`, `next`), `pendingLeaveRequests`, `pendingCorrectionRequests`, `unreadNotifications`.
- `team` for ADMIN and HR (`scope: "COMPANY"`) and MANAGER (`scope: "TEAM"`, direct reports), otherwise `null`: `headcount`, `todayAttendance` (`marked`, `notMarked`, `byStatus`), `pendingApprovals` (`total`, `leave`, `corrections`), `onLeaveToday`, `tasks`.

Lists are `{ total, items }` and show a few rows. `notMarked` counts active employees with no attendance record today.

## Notifications and live updates

### Notifications

Each login sees only its own notifications. They are kept for 90 days.

| Method | URL | Result |
|---|---|---|
| GET | `/notifications` | Newest first. Query `page`, `pageSize`, `unread=true\|false` |
| GET | `/notifications/unread-count` | `{ unreadCount }` |
| POST | `/notifications/:id/read` | The notification |
| POST | `/notifications/read-all` | `{ updated, unreadCount }` |

```json
{
  "id": "uuid",
  "type": "leave.approved",
  "title": "Leave request approved",
  "body": "Your leave request for Casual Leave (2026-04-06) was approved.",
  "entityType": "leave",
  "entityId": "uuid",
  "isRead": false,
  "readAt": null,
  "createdAt": "2027-01-02T09:49:10.302Z"
}
```

`entityType` is `leave`, `correction_request`, `task`, or `project`. Types:

- `leave.` and `correction_request.` followed by `created`, `approved`, `rejected`, `cancelled`. New requests go to the direct manager, or to ADMIN and HR when there is none.
- `task.assigned`, `task.unassigned`, `task.due_date_changed`, `task.cancelled`, `task.commented`, `task.blocked`, `task.done`.
- `project.manager_assigned`, `project.lead_added`, `project.member_added`, `project.removed`.

The person who acted is not notified. Show `title` and `body` as plain text.

### Live updates with Socket.IO

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost:4001', {
  auth: (cb) => cb({ token: getAccessToken() }),
});
```

Connect to the backend origin without `/api/v1`. The server only sends events. Up to 10 connections per user.

| Event | Payload |
|---|---|
| `notification:new` | `{ notification, unreadCount }` |
| `notification:read` | `{ id, all, readAt, unreadCount }` |
| `data:changed` | `{ resource, id, action, at }` |
| `session:ended` | `{ reason }` |

`resource` is `task`, `project`, `leave`, `correction_request`, `attendance`, or `dashboard`. `data:changed` carries no record data and goes only to users who may see that record. Refetch it from the API.

- Refetch visible data and the unread count on every `connect`, because missed events are not replayed.
- Debounce refetches by 300-500 ms. A `404` afterwards means access was lost.
- On a `dashboard` event with no matching record event, also refetch open task and project views.
- After `session:ended` the server disconnects. On `TOKEN_EXPIRED` refresh the token and call `socket.connect()`. On `ROLE_CHANGED` reload the user and reconnect. Otherwise sign out.
- On `connect_error` with `err.data.code` `UNAUTHORIZED`, refresh once and retry.

## Frontend implementation guide

This guide shows how to build the screens for the features above. The examples follow the web app in `frontend/payroll-admin/frontend/src`. File names, tag names, and helpers mentioned here come from that app. The same rules apply to the mobile app.

Suggested order: extend `team.js`, add live updates and notifications, then the dashboard, self check-in, correction requests, forgot password, my profile, and employee import.

### Prepare the API client

`services/team.js` needs a few additions before the new screens can work.

- **Socket token.** Export `const getAccessToken = () => accessToken` and `const apiBase = base`. Keep the token in memory only.
- **Public calls.** `teamRequest` needs a signed-in user. Add `forgotPassword(body)` and `resetPassword(body)` that call the internal `request(path, "POST", body)`.
- **File upload.** When `body` is `FormData`, send it as it is and leave out `Content-Type`, so the browser adds the multipart boundary.
- **File download.** Add a download option that returns `await response.blob()` on success and still parses JSON on errors. Go through `teamRequest` so an expired token is refreshed.
- **Error details.** Keep `error.details` for `/punches/me`, `/corrections/requests`, `/employees/import`, `/auth/forgot-password`, and `/auth/reset-password`. Keep the existing `if (closed)` branch first so closed-month details survive.
- **Error code.** `queryTeam` in `services/directoryApi.js` drops `error.code`. Copy it into the returned error when a screen needs it. The reset page can call `resetPassword` directly, which also keeps the password out of Redux.

```js
const isForm = body instanceof FormData;
if (body && !isForm) headers["Content-Type"] = "application/json";
const response = await fetch(base + path, {
  method, headers, credentials: "include", cache: "no-store",
  body: isForm ? body : body ? JSON.stringify(body) : undefined,
});
if (download && response.ok) return response.blob();
const result = await response.json();
```

Pass `download` through `teamRequest` to `request`.

### Register cache tags

Add these new tag types and every existing type the socket code invalidates to `tagTypes` in `services/api.js`. RTK Query ignores a tag type that no loaded module has registered.

| New tag | Used by |
|---|---|
| `Dashboard` | `GET /dashboard` |
| `Notification` | `GET /notifications` |
| `UnreadCount` | `GET /notifications/unread-count` |
| `SelfPunch` | `GET /punches/me/today` and `GET /punches/me` |
| `CorrectionRequest` | Own and approver correction request lists and details |
| `MyProfile` | `GET /employees/me` |

```js
// Add to tagTypes in services/api.js
"Dashboard", "Notification", "UnreadCount", "SelfPunch", "CorrectionRequest", "MyProfile",
"Task", "TaskAssignee", "TaskDetail", "TaskActivity", "Project", "ProjectTeam", "ProjectTasks",
"LeaveRequest", "LeaveBalance", "AttendanceDay", "AttendanceMonth", "Correction",
```

### Map events to cache tags

Invalidate tags and let RTK Query refetch. The person who made the change also receives `data:changed`, so keep the existing `invalidatesTags` on mutations. That way the screen still updates when the socket is down.

| `data:changed` | Tags to invalidate |
|---|---|
| `task` with `action: "commented"` | `TaskDetail` and `TaskActivity` for that `id` |
| `task`, any other action | `{ type: "Task", id: "LIST" }`, `Task`, `TaskAssignee`, `TaskDetail`, `TaskActivity` for that `id`, and all of `ProjectTasks` |
| `project` | `{ type: "Project", id: "LIST" }`, `Project` and `ProjectTeam` for that `id`, and all of `Task`, `TaskAssignee`, `TaskDetail`, `TaskActivity`, `ProjectTasks` |
| `leave` | `LeaveRequest`, `LeaveBalance`, `AttendanceDay`, `AttendanceMonth` |
| `correction_request` | `CorrectionRequest`, `AttendanceMonth` |
| `correction_request` with `action: "approved"` | Also `Correction`, `AttendanceDay`, `SelfPunch` |
| `attendance` | `AttendanceDay`, `AttendanceMonth`, `SelfPunch`, `Correction` |
| `dashboard` | `Dashboard` |
| `dashboard` with no record event having the same `at` | Also all task and project tags, because the user lost access to one of them |
| `connect` (first connection and every reconnect) | Every tag in this table plus `Notification` and `UnreadCount` |

- A project change can change which tasks a user sees, so refresh all task tags.
- `attendance` events can have `id: null`, for example after a recalculation or a month close. Always refresh the whole type.
- Treat an unknown `action` like any other change to that resource. Ignore an unknown `resource`.
- Employee, shift, holiday, settings, and leave type or balance edits send no events. Refetch those screens when they open or when the window regains focus.

```js
// services/realtimeTags.js
const WORK = ["Task", "TaskAssignee", "TaskDetail", "TaskActivity", "Project", "ProjectTeam", "ProjectTasks"];
const ALL = [...WORK, "LeaveRequest", "LeaveBalance", "AttendanceDay", "AttendanceMonth",
  "Correction", "CorrectionRequest", "SelfPunch", "Dashboard", "Notification", "UnreadCount"];
const forId = (types, id) => types.map(type => (id ? { type, id } : type));

export function tagsFor({ resource, id, action }) {
  switch (resource) {
    case "task":
      return action === "commented"
        ? forId(["TaskDetail", "TaskActivity"], id)
        : [{ type: "Task", id: "LIST" }, "ProjectTasks",
          ...forId(["Task", "TaskAssignee", "TaskDetail", "TaskActivity"], id)];
    case "project":
      return [{ type: "Project", id: "LIST" }, ...forId(["Project", "ProjectTeam"], id),
        "Task", "TaskAssignee", "TaskDetail", "TaskActivity", "ProjectTasks"];
    case "leave":
      return ["LeaveRequest", "LeaveBalance", "AttendanceDay", "AttendanceMonth"];
    case "correction_request":
      return ["CorrectionRequest", "AttendanceMonth",
        ...(action === "approved" ? ["Correction", "AttendanceDay", "SelfPunch"] : [])];
    case "attendance":
      return ["AttendanceDay", "AttendanceMonth", "SelfPunch", "Correction"];
    case "dashboard":
      return ["Dashboard"];
    default:
      return [];
  }
}

export function createRefresher(dispatch, api) {
  const pending = new Map();
  let timer;
  let lastRecordAt;

  const queue = tags => {
    for (const tag of tags) pending.set(JSON.stringify(tag), tag);
    // A fixed window keeps a steady stream of events from delaying the refresh forever.
    timer ??= setTimeout(() => {
      timer = undefined;
      const batch = [...pending.values()];
      pending.clear();
      dispatch(api.util.invalidateTags(batch));
    }, 400);
  };

  return {
    queue,
    refreshAll: () => queue(ALL),
    onChange(event) {
      if (event.resource !== "dashboard") lastRecordAt = event.at;
      else if (event.at !== lastRecordAt) queue(WORK);
      queue(tagsFor(event));
    },
    stop() {
      clearTimeout(timer);
      pending.clear();
    },
  };
}
```

The record event always arrives just before its `dashboard` event.

### Connect the socket

Install `socket.io-client` (version 4). Open one connection per browser tab, after sign-in. Skip it for `PLATFORM_ADMIN` and while `mustChangePassword` is true.

```js
// services/realtime.js
import { io } from "socket.io-client";
import { api } from "./api.js";
import { apiBase, getAccessToken, getUser, logout, refreshSession, teamRequest } from "./team.js";
import { createRefresher } from "./realtimeTags.js";

export function startRealtime(dispatch, { onNotification } = {}) {
  const origin = new URL(apiBase, window.location.origin).origin;
  const refresher = createRefresher(dispatch, api);
  let stopped = false;
  let usedToken;
  let authRetried = false;
  let retryTimer;

  const socket = io(origin, {
    // Called on every attempt, so a reconnect uses the newest token.
    auth: cb => {
      usedToken = getAccessToken();
      cb({ token: usedToken });
    },
    reconnectionDelayMax: 10000,
  });

  const reconnect = () => {
    if (!stopped && getUser() && !getUser().mustChangePassword) socket.connect();
  };
  const retryLater = () => {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(reconnect, 15000);
  };
  const renew = async () => {
    try {
      // A REST call may already have refreshed the token.
      if (usedToken === getAccessToken()) await refreshSession();
      reconnect();
    } catch {
      // refreshSession clears the user when the session is really over.
      if (getUser()) retryLater();
    }
  };
  const reloadUser = async () => {
    try {
      await teamRequest("/auth/me");
      reconnect();
    } catch {
      if (getUser()) retryLater();
    }
  };

  socket.on("connect", () => {
    authRetried = false;
    refresher.refreshAll();
  });
  socket.on("data:changed", refresher.onChange);
  socket.on("notification:new", ({ notification }) => {
    refresher.queue(["Notification", "UnreadCount", "Dashboard"]);
    onNotification?.(notification);
  });
  socket.on("notification:read", () => {
    refresher.queue(["Notification", "UnreadCount", "Dashboard"]);
  });

  socket.on("session:ended", ({ reason }) => {
    if (reason === "TOKEN_EXPIRED") renew();
    else if (reason === "ROLE_CHANGED") {
      dispatch(api.util.resetApiState());
      reloadUser();
    } else if (reason === "PASSWORD_CHANGE_REQUIRED") reloadUser();
    else logout();
  });

  socket.on("connect_error", err => {
    // Network errors: Socket.IO retries by itself.
    if (socket.active) return;
    const code = err.data?.code;
    if (code === "UNAUTHORIZED") {
      if (authRetried) {
        authRetried = false;
        return retryLater();
      }
      authRetried = true;
      renew();
    } else if (code === "PASSWORD_CHANGE_REQUIRED") reloadUser();
    else if (code !== "FORBIDDEN") retryLater();
  });

  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    refresher.stop();
    socket.removeAllListeners();
    socket.disconnect();
  };
}
```

```jsx
// In the signed-in layout
const userId = user?.id;
const companyId = user?.company?.id;
const blocked = Boolean(user?.mustChangePassword);

useEffect(() => {
  if (!userId || !companyId || blocked) return undefined;
  return startRealtime(dispatch);
}, [dispatch, userId, companyId, blocked]);
```

Depend on the ids. `team.js` publishes a new user object after every refresh, and depending on that object would reopen the socket each time. The cleanup function closes the socket on logout or account change. `app/store.js` already clears the cache on logout.

| `session:ended` reason | What to do |
|---|---|
| `TOKEN_EXPIRED` | Normal. Refresh the token and reconnect |
| `ROLE_CHANGED` | Clear cached data, reload the user, reconnect |
| `PASSWORD_CHANGE_REQUIRED` | Reload the user so the change-password screen opens |
| `LOGOUT`, `SESSION_EXPIRED`, `SESSION_REVOKED`, `TOKEN_REUSE`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `USER_DEACTIVATED`, `ACCESS_REVOKED`, or anything else | Sign out and show the login page |

| `connect_error` code | What to do |
|---|---|
| No code | Wait. Socket.IO reconnects by itself |
| `UNAUTHORIZED` | Refresh the token and retry |
| `PASSWORD_CHANGE_REQUIRED` | Reload the user |
| `FORBIDDEN` | Stop trying |
| `RATE_LIMITED` (more than 10 connections) or `INTERNAL_ERROR` | Retry later |

Socket.IO does not retry after the server refuses or closes a connection, which is why the code calls `socket.connect()`.

### Reconnect and fallback

- Events sent while the socket was offline are lost. The `connect` handler covers this by refreshing everything.
- Call `setupListeners(store.dispatch)` once and set `refetchOnFocus` and `refetchOnReconnect` on live screens.
- While the socket is disconnected, poll the unread count and the open screen about every 60 seconds. Stop polling after `connect`.
- Refetch the dashboard and self check-in state when the company date changes.
- Behind a reverse proxy, forward `/socket.io/` with WebSocket upgrade headers. The frontend origin must be listed in the backend `CORS_ORIGIN`.

### Protect form input

A live update may replace cached data at any moment. It must never erase what the user is typing.

- Copy server data into form state once, when the form opens. Do not reset the form in an effect that depends on the fetched record, and do not use `updatedAt` as a React `key`.
- Keep comment boxes, reject notes, and progress sliders in local state. Clear them only after a successful save.
- If the record changes while the form is dirty, keep the draft and show "This was updated by someone else" with a **Load latest** button.
- If the form is untouched, apply the new values silently.
- On save, send only the fields the user changed, so older values in the form do not overwrite someone else's edit.
- Keep filters, page number, scroll position, and expanded rows during a background refetch. Show the full-page loader only for `isLoading`.
- If the record can no longer be edited, for example a request someone else approved, disable saving and explain why.
- If a detail refetch returns `404`, hide the stale record. RTK Query keeps the old `data` after a failed refetch, so check `error` first. Show "This item is no longer available" and a link back to the list.

```jsx
const [base, setBase] = useState(record);
const [draft, setDraft] = useState(() => toDraft(record));
const dirty = !sameDraft(draft, toDraft(base));
const stale = record.updatedAt !== base.updatedAt;

const loadLatest = () => {
  setBase(record);
  setDraft(toDraft(record));
};

useEffect(() => {
  if (stale && !dirty) loadLatest();
}, [record, stale, dirty]);
```

Mount this form only after `record` has loaded. `toDraft` and `sameDraft` are helpers you write for each form. After a successful save, set `base` and `draft` from the saved record so the user's own change is not reported as someone else's.

### Notifications screen

- Put a bell with the unread count in the header. Load the count from `GET /notifications/unread-count`.
- Load the list when the panel opens. Offer **All** and **Unread** tabs, paging with `meta`, and **Mark all as read**.
- On click, mark the item read and navigate. Navigate even if marking read fails.
- Render `title` and `body` as text. Never use `dangerouslySetInnerHTML`.
- Show a toast only for `notification:new`. Skip toasts for items loaded on reconnect.
- If you write `unreadCount` from an event straight into the cache, replace the value. Do not add or subtract one.

| Notification | Opens |
|---|---|
| `leave.created`, `correction_request.created` | Approver view of that request |
| `*.approved`, `*.rejected` | The employee's own view of that request |
| `correction_request.cancelled` | Approver view |
| `leave.cancelled` | Either side can receive it. Try the own view first. If that returns `404` and the user is an approver, open the approver view |
| `task.*` | Task detail |
| `project.*` | Project detail |
| `task.unassigned`, `project.removed` | The task or project list |
| Unknown `entityType` | Nothing. Just mark it read |

### Dashboard screen

- Build the page from the sections that are present. Show personal cards when `me` is set and team cards when `team` is set. A manager sees both.
- Title the team section "Company" for `scope: "COMPANY"` and "My team" for `scope: "TEAM"`.
- Use `total` for counts and link to the full list when `total` is larger than `items.length`.
- `me.todayAttendance` is `null` before any attendance exists today. Show "Not marked yet".
- `me.leaveBalances.balances` is an array. Each item has `leaveType`, `allocated`, `used`, `pending`, and `available`.
- `me.monthAttendance.byStatus` and `team.todayAttendance.byStatus` are keyed by attendance status. Show `workedMinutes` as hours and minutes.
- Link `overdue`, `dueToday`, and pending approvals to the matching filtered lists.
- `upcomingHolidays[].daysAway` is `0` for today.
- Take the check-in button state from `GET /punches/me/today`.

### Self check-in screen

- Add `{ key: "attendanceSelfCheckInEnabled", label: "Self check-in", toggle: true }` to `services/settingsFields.js`. Invalidate `SelfPunch` after saving.
- Decide whether to show the card from `GET /punches/me/today`. Hide it on `404` or `DISABLED`.
- For other `blockedReason` values, show a short explanation and no button.

| State | Button |
|---|---|
| `NOT_CHECKED_IN` | **Check in** sends `CHECK_IN` |
| `CHECKED_IN` | **Check out** sends `CHECK_OUT` |
| `CHECKED_OUT` with `checkOutAvailableAt` | **Update check-out** sends `CHECK_OUT` after a confirmation |

- Keep check-out disabled until `checkOutAvailableAt`. Measure time with the server clock: `const offset = Date.parse(serverTime) - Date.now()`, then compare with `Date.now() + offset`.
- Disable the button while the request runs. Send only `action` and `source`.
- Refetch `SelfPunch` after success and after any error. On success also invalidate `AttendanceDay`, `AttendanceMonth`, and `Dashboard`.
- Label the card with `shiftDate`, which can be yesterday for a night shift.
- Add `WEB` and `MOBILE` to the punch source filter in `components/attendance/AttendanceTable.jsx`, and accept `SELF` wherever punch methods are listed.

### Correction request screens

**Employee form**

- Open it from an attendance day with `shiftDate` filled in, or from a "My correction requests" page.
- Let the user fill in check-in, check-out, or both. Omit an empty time.
- Convert the entered time in the company timezone with `localInstant(date, time, zone)` from `utils/companyTime.js`. The backend accepts the `Z` form it returns. For a night shift, let the user pick the next date for check-out.
- Show `details.fieldErrors` from a `422` and `details.field` from a `409` next to the input.
- Show **Cancel** only while `PENDING`. Show `decisionNote` on decided requests.

**Approver inbox**

- Show it to ADMIN, HR, and MANAGER, filtered to `status=PENDING` by default.
- Hide the decision buttons on the user's own request.
- On approve, omit an empty `note`, because `""` fails validation. On reject, require 5-500 characters.
- On `409`, show the message and refetch. Someone else may have decided, or the employee may have cancelled.
- After any successful action, invalidate the same tags as the matching event, plus `Dashboard`.

**Month closing**

Add `pendingCorrectionRequests: "Pending correction requests"` to `groups` in `pages/MonthClosing.jsx`. Each item has `id`, `shiftDate`, and `employee`. Without this, a month can be blocked with no visible reason.

### Forgot password screens

1. Add a **Forgot password?** link on the login page. Prefill `companyCode` and `email` from the login form.
2. After `200`, always show the same confirmation and suggest checking spam. Disable resending for 60 seconds.
3. Make `/reset-password` a public route that works whether or not someone is signed in. Set the backend `APP_URL` to the frontend origin.
4. Read `token` once into component state, then remove it with `history.replaceState`. Keep it out of storage, logs, and analytics. If the page is reloaded after that, ask the user to open the email link again.
5. Ask for the new password twice and check the rules before sending. Send only `token` and `newPassword`.
6. On `200`, clear any local session and go to login with a success message. On `INVALID_RESET_TOKEN`, offer a link to request a new email. On `422`, keep the token and show the field error. On `429`, ask the user to wait.

In development with an empty `SMTP_HOST`, the backend prints the reset link in its log.

### My profile and import screens

- **My profile.** Reuse the employee detail layout without edit controls. On `404`, show "No employee profile is linked to this login".
- **Import.** Show it only to ADMIN and HR, as four steps:

1. Download the template. Name the file yourself, for example `employee-import-template.xlsx`, because the browser cannot read `Content-Disposition` across origins. Remind the user to replace the example row.
2. Choose a file. Check the extension and the 2 MB limit, then call `POST /employees/import?dryRun=true`.
3. Show the counts and an error table with row, column, and message. Label a `null` field as "Whole row". Enable **Import** only when `valid` is true. Choosing another file clears the result.
4. Upload the same file to `POST /employees/import`. On `201`, show `importedCount` and invalidate `Employee`, `TeamEmployee`, `Dashboard`, and `AttendanceMonth`.

```js
const form = new FormData();
form.append("file", file);
const { data } = await teamRequest("/employees/import?dryRun=true", "POST", form);
```

On `422`, use `error.details.errors` for the table when it exists. Otherwise show `error.message`, which covers header and row-limit problems. On `409`, run the check again. Do not retry a save automatically after a network error, because it may have succeeded. Reload the employee list first.

### Mobile notes

- Use the same `socket.io-client` setup and send `source: "MOBILE"` for self check-in.
- Disconnect in the background and reconnect when the app becomes active. The `connect` handler refreshes the data.
- Socket events arrive only while the app is open. The backend has no push notifications for a closed app.

### Testing checklist

Use two browsers or a private window, one signed in as a manager and one as their employee.

**Live updates**

- [ ] Assigning a task shows it on the employee's screen and raises the bell count without a reload.
- [ ] Only one socket connection is open per tab, including after a token refresh.
- [ ] Going offline, making a change in the other browser, and coming back online shows that change.
- [ ] Removing the employee from a task while it is open replaces the detail with the unavailable message.
- [ ] A half-typed comment or edit survives an update from the other user.
- [ ] The connection recovers by itself after the access token expires.
- [ ] Changing a user's role updates their menu. Deactivating them signs them out.
- [ ] Logging out closes the socket, and the next user sees none of the previous data.
- [ ] With the socket blocked, screens still work and polling runs.

**Notifications and dashboard**

- [ ] Reading a notification in one tab lowers the count in another tab of the same user.
- [ ] Each notification type opens the right screen.
- [ ] An employee sees only personal cards, a manager sees both sections, and an unlinked admin sees only company cards.

**Self check-in and corrections**

- [ ] The check-in card is hidden until the setting is turned on.
- [ ] Check in, wait, check out, and update check-out all work. A double click creates one punch.
- [ ] A wrong device clock does not enable check-out early.
- [ ] An employee without a shift sees the explanation.
- [ ] A correction request reaches the manager, and approval updates attendance on both screens.
- [ ] Rejecting without a note is blocked, and approving without a note works.
- [ ] A night-shift check-out after midnight is accepted for the previous `shiftDate`.
- [ ] A pending request appears as a month-closing blocker.

**Password, profile, and import**

- [ ] Known and unknown emails show the same confirmation.
- [ ] The reset link works once, removes the token from the address bar, and signs out other sessions.
- [ ] A weak password shows an error and the same link still works afterwards.
- [ ] My profile loads for an employee and shows the empty state for an unlinked login.
- [ ] Both templates download. A file with one bad row lists the error and saves nothing.
- [ ] A valid file imports every row and the employee list updates.

## Checks the form should handle

| Action | Result |
|---|---|
| Empty create body | `422`, each missing field named |
| Duplicate designation name or code | `409` |
| Duplicate employee code or email | `409` |
| `POST /users` with an employee email | `409` |
| Change a linked user's name or email with `PATCH /users/:id` | `409` |
| Inactive department or designation | `409` |
| Unknown department, designation, manager, or employee | `404` |
| Department, designation, employee, shift, or leave type id from another company | `404` |
| Invalid UUID in the URL | `422` |
| Deactivate designation or department that still has active employees | `409` |
| Employee reports to themselves, the chain loops, or the reporting manager login is not `MANAGER` | `409` |
| MANAGER tries to create or edit | `403` |
| HR assigns a role other than `EMPLOYEE`, `TEAM_LEAD`, or `MANAGER` | `403` |
| HR changes the email of, deactivates, or reactivates an employee with a protected login | `403` |
| No token | `401` |
| Deactivated employee tries to log in | `403` |
| Duplicate shift name or code | `409` |
| Change timing of an assigned shift | `409` |
| Deactivate a shift used by an active employee | `409` |
| Punch without timezone | `422` |
| Duplicate punch, inactive employee, or no shift for the punch | `409` |
| Attendance for a future date or too long a range | `422` |
| Calculate attendance for an employee without a shift | `409` |
| Correction without a reason, or with a punch time that has no timezone | `422` |
| Future punch, duplicate corrected punch, ignore an ignored punch, or restore a punch that is not ignored | `409` |
| MANAGER or EMPLOYEE tries to create a correction | `403` |
| Leave without a reason, invalid dates, missing hourly hours, or allocated days that are not 0.25-day steps | `422` |
| `GET /leaves/balances` without `employeeId` and `year` | `422` |
| `GET /leaves/me/balances` without `year` | `422` |
| Overlapping leave, insufficient balance, no shift, weekly-off-only range, joining date, year change, or inactive employee | `409` |
| Decide own leave, manager decides someone else's report, or employee cancels approved leave | `403` |
| Approve or reject a request that is not pending | `409` |
| Punch, correction, leave write, or attendance calculate on a closed month | `409` |
| Close the current or a future month, close with blockers, or reopen a month that is not closed | `409` |
| Reopen as `HR` | `403` |
| Invalid month such as `2026-13` | `422` |
| Reopen without a reason, or a reason shorter than 5 characters | `422` |
| Company login without `companyCode` | `401` |
| Inactive company login | `403` |
| Temporary password still pending | `403` `PASSWORD_CHANGE_REQUIRED` |
| Temporary password expired | `403` `TEMPORARY_PASSWORD_EXPIRED` |
| Wrong current password on change-password | `422` |
| Platform admin calls `/employees` or another company API | `403` |
| Company admin calls `GET /companies` | `403` |
| Read another company's department, employee, or other record | `404` |
| Duplicate company code | `409` |
| Invalid company timezone | `422` |
| Empty settings patch, percents out of order, short-leave charge above half-day charge, or invalid settings timezone | `422` |
| Half-day, short, or hourly leave while that company switch is false, or the leave type does not allow it | `409` |
| Hourly leave above `leaveHourlyMaxHours` or above that shift's scheduled hours | `409` |
| MANAGER or EMPLOYEE patches settings | `403` |
| Platform admin calls `/settings` | `403` |
| Employee assigns another person | `403` |
| Team lead assigns someone who is not a member under them on that project | `403` |
| Team lead assigns other people without `projectId` | `422` |
| Manager assigns someone who does not report to them without `projectId` | `403` |
| Manager uses `TEAM` without `projectId` and has no active direct reports, or more than 50 | `409` |
| `TEAM` without `projectId` sent with `assigneeIds`, or sent by ADMIN or HR | `422` |
| Place a member under an inactive team lead | `409` |
| Another request changed the same task or project at the same moment | `409`. Reload and retry |
| Manager, team lead, or employee assigns a department | `403` |
| Another manager reads a project or task they do not belong to | `404` |
| Add a project team lead who does not have `TEAM_LEAD`, or a member who does not report to the project manager | `409` |
| Task, project, employee, or department id from another company | `404` |
| Proof URL that is not `http` or `https` | `422` |
| Proof while the task is still `TODO` | `409` |
| Progress update by someone who is not an assignee | `403` |
| TEAM_LEAD calls leave approve, `GET /leaves`, or `GET /employees` | `403` |

## Suggested screens

1. Company login form with `companyCode`, email, and password. Platform admin login without `companyCode`.
2. Change-password screen when `mustChangePassword` is true or any API returns `PASSWORD_CHANGE_REQUIRED`. After success, send the user back to login.
3. Platform admin company list, create-company form, and deactivate action.
4. Designations table with search, active filter, create, edit, and deactivate.
5. Employee form with department, designation, and reporting-manager dropdowns loaded from the active lists.
6. Optional login section on the employee form: role and temporary password.
7. Employee table with search and filters for department, designation, and active status.
8. Employee detail with a button to create a login when `user` is `null`.
9. Shifts table with create, edit, and deactivate.
10. Shift section on the employee detail: current shift, assign or change shift, and history.
11. Punches table with employee and date filters, plus a test-punch form for ADMIN and HR.
12. Attendance table with date, department, employee, and status filters, and a calculate button.
13. Monthly attendance summary.
14. Correction actions on a punch or attendance day: add missing punch, ignore, restore. Show the reason and before/after status.
15. My attendance page for employees, with their correction history.
16. Leave type and yearly balance screens for ADMIN and HR.
17. Leave request list with approve, reject, and cancel. Employee apply-leave form and own request list.
18. Month close screen for ADMIN and HR: year list, blocker counts, close, and ADMIN reopen with a reason.
19. Company settings screen for ADMIN and HR: timezone, attendance percents and short-day switch, break rule, repeat-punch minutes, single-punch status, half-day/short/hourly leave switches and charges, hourly max hours, and payroll day basis. Show the saved values on attendance and leave forms. Enable `SHORT` and `HOURLY` on the leave form only when the company and leave type allow them.
20. Project team screen: create a project, add members directly under the manager or under optional team leads, and move members between them. Show only projects the login belongs to, except ADMIN and HR.
21. Tasks board or list with filters for status, project, assignee, due date, and overdue. Employee create form for a personal task. Manager and team-lead assign form loaded from `/tasks/assignees?projectId=`. Manager non-project assign form loaded from `/tasks/assignees`. ADMIN and HR department assign. Task detail with per-assignee progress, checklist, comments, proof links, and activity.
22. Forgot password and `/reset-password` pages.
23. My profile, check-in button, attendance correction requests and approvals.
24. Employee import with template download, dry-run preview, and per-row errors.
25. Dashboard, notification bell, and live refresh over Socket.IO.

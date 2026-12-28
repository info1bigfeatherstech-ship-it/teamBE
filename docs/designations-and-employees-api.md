# Designations and Employees API

Frontend handoff for the Designations and Employees work.

Base URL: `http://localhost:4001/api/v1`

Every request below needs:

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
```

Login, refresh, and logout must send cookies:

```js
fetch(url, { credentials: 'include' })
```

CORS currently allows `http://localhost:5173`. Another frontend origin must be added to `CORS_ORIGIN`.

## What each record means

| Record | Meaning | Example |
|---|---|---|
| Role | What the person can do after login | `ADMIN`, `HR`, `MANAGER`, `EMPLOYEE` |
| Department | Which part of the company | Sales |
| Designation | Job title | Sales Manager |
| User | Login account: email, password, role | `rahul@teamcentro.local` |
| Employee | HR record: code, department, designation, joining date | `EMP-001` |

`POST /users` creates only a login. It does not accept a department or designation.

An employee can exist without a login. A login can be created with the employee, or later.

## Permissions

| API | ADMIN | HR | MANAGER | EMPLOYEE |
|---|---|---|---|---|
| Read departments, designations, employees | Yes | Yes | Yes | No |
| Create, update, deactivate them | Yes | Yes | No | No |

`MANAGER` and `EMPLOYEE` receive `403` on write calls. Missing or expired login receives `401`.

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

1. Login with `POST /auth/login`. Keep `accessToken` in memory. The refresh token stays in the cookie.
2. Designation screen: list, create, edit, deactivate designations.
3. Employee screen: load active departments and designations for the dropdowns.
4. If the employee should log in, also load roles and send `login.roleId` and `login.password`.
5. Employee list can filter by department and designation.

Dropdown calls:

| Dropdown | Call |
|---|---|
| Department | `GET /organization/departments?isActive=true&pageSize=100` |
| Designation | `GET /organization/designations?isActive=true&pageSize=100` |
| Role, only for ADMIN | `GET /roles?isActive=true&pageSize=100` |
| Reporting manager | `GET /employees?isActive=true&pageSize=100` |

HR can read roles. Only ADMIN can call `/users` and `/roles` write APIs. Creating an employee login does not use `/users`; it uses the employee API.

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

### Create a login later

`POST /employees/:id/login`

```json
{
  "roleId": "employee-role-uuid",
  "password": "Temp@12345"
}
```

Success: `201`. If the employee already has a login, the API returns `409`. If the employee is inactive, the API returns `409`.

### Employee fields

| Field | Create | Update | Rule |
|---|---|---|---|
| `employeeCode` | Required | Optional | Unique, 2-30 characters, starts with a letter or number, only `A-Z`, `0-9`, `_`, `-`. Stored uppercase |
| `firstName` | Required | Optional | 2-80 characters |
| `lastName` | Required | Optional | 2-80 characters |
| `email` | Required | Optional | Unique. Stored lowercase |
| `phone` | Optional | Optional | 10-15 digits, optional leading `+`. Send `null` to clear |
| `departmentId` | Required | Optional | Must be an active department |
| `designationId` | Required | Optional | Must be an active designation |
| `reportingManagerId` | Optional | Optional | Active employee. Cannot be the same employee. Cannot create a cycle. Send `null` to clear |
| `dateOfJoining` | Required | Optional | `YYYY-MM-DD` |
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

Reactivating an employee does not reactivate the login. An ADMIN must set the user active with `PATCH /users/:id` and `{ "isActive": true }`.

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

`user` is `null` when the employee has no login. `reportingManager` is `null` when none is assigned.

## Checks the form should handle

| Action | Result |
|---|---|
| Empty create body | `422`, each missing field named |
| Duplicate designation name or code | `409` |
| Duplicate employee code or email | `409` |
| Inactive department or designation | `409` |
| Unknown department, designation, manager, or employee | `404` |
| Invalid UUID in the URL | `422` |
| Deactivate designation or department that still has active employees | `409` |
| Employee reports to themselves, or the chain loops | `409` |
| MANAGER tries to create or edit | `403` |
| No token | `401` |
| Deactivated employee tries to log in | `403` |

## Suggested screens

1. Designations table with search, active filter, create, edit, and deactivate.
2. Employee form with department, designation, and reporting-manager dropdowns loaded from the active lists.
3. Optional login section on the employee form: role and temporary password.
4. Employee table with search and filters for department, designation, and active status.
5. Employee detail with a button to create a login when `user` is `null`.

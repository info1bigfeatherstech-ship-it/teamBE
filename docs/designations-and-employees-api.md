# Team Centro API for Frontend

Frontend handoff for Designations, Employees, Shifts, Punches, and Attendance.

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
| Shift | Office timing, grace, break, and weekly off | 09:30-18:30, Sunday off |
| Shift assignment | Which shift an employee follows from a date | `EMP-001` on General from 2026-04-01 |
| Punch | One office check-in or check-out event | `EMP-001` at 09:32 |
| Attendance | Calculated result for one employee on one day | `PRESENT`, 15 minutes late |

`POST /users` creates only a login. It does not accept a department or designation.

An employee can exist without a login. A login can be created with the employee, or later.

## Permissions

| API | ADMIN | HR | MANAGER | EMPLOYEE |
|---|---|---|---|---|
| Read departments, designations, employees | Yes | Yes | Yes | No |
| Create, update, deactivate them | Yes | Yes | No | No |
| Read shifts, punches, attendance | Yes | Yes | Yes | No |
| Manage shifts, record punches, calculate attendance | Yes | Yes | No | No |
| Read own attendance with `/attendance/me` | Yes | Yes | Yes | Yes |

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
6. Shift screen: create shifts, then assign a shift to an employee from a date.
7. Punch screen: view punches. Until machines are connected, ADMIN or HR can record test punches.
8. Attendance screen: view daily attendance and the monthly summary.
9. Employee self-service: show `/attendance/me` and `/attendance/me/summary`.

Dropdown calls:

| Dropdown | Call |
|---|---|
| Department | `GET /organization/departments?isActive=true&pageSize=100` |
| Designation | `GET /organization/designations?isActive=true&pageSize=100` |
| Role, for ADMIN and HR | `GET /roles?isActive=true&pageSize=100` |
| Reporting manager | `GET /employees?isActive=true&pageSize=100` |
| Shift | `GET /shifts?isActive=true&pageSize=100` |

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

Reactivating an employee also reactivates the linked login. Reactivation returns `409` when the employee's department, designation, or assigned shift is inactive. Activate that record first.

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

`user` is `null` when the employee has no login. `reportingManager` is `null` when none is assigned. `currentShift` is the shift for today in `Asia/Kolkata`, or `null` when none is assigned for today.

## Shifts

All times use office time in `Asia/Kolkata` and the `HH:mm` format. If `endTime` is earlier than `startTime`, the shift crosses midnight and `crossesMidnight` is `true`.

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
  "assignment": { "id": "uuid" }
}
```

`assignment` is the full assignment object. Returns `404` when the employee does not exist or has no shift on that date.

## Punches

Punches come from office biometric machines. There is no phone, GPS, or selfie punch. Until machines are connected, ADMIN or HR can record `SIMULATOR` or `MANUAL` punches. Punches cannot be edited or deleted.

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
| `source` | `TERMINAL`, `MANUAL`, `SIMULATOR` | All |
| `method` | `FINGERPRINT`, `FACE`, `MANUAL` | All |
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

`punchedAt` is returned in UTC. Convert it to `Asia/Kolkata` for display. `shiftDate` is the attendance day the punch belongs to. A night-shift checkout after midnight has the previous date as `shiftDate`.

## Attendance

One record exists per employee per day. Attendance updates when a punch is recorded, and the server recalculates the last three days every hour.

### How it is calculated

- The first punch is check-in and the last punch is check-out. A repeat punch within one minute is not a check-out.
- Arriving after the grace period counts late minutes from the shift start.
- Leaving before the shift ends counts early leave minutes.
- Break is deducted when the employee stayed at least half of the shift.
- `scheduledMinutes` is the shift length minus the break.

| Status | Meaning |
|---|---|
| `IN_PROGRESS` | Shift has started and has not ended |
| `PRESENT` | Worked at least 75% of scheduled minutes |
| `HALF_DAY` | Worked at least 40% of scheduled minutes |
| `ABSENT` | No punch, or worked less than 40% |
| `MISSING_PUNCH` | Only one punch |
| `WEEKLY_OFF` | Weekly off day. Work done on that day is still stored |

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
  "punchCount": 2,
  "scheduledMinutes": 480,
  "workedMinutes": 465,
  "lateMinutes": 15,
  "earlyLeaveMinutes": 0,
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

`checkInTime` and `checkOutTime` are already in office time. Check-in and check-out fields are `null` when missing.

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
    "ABSENT": 1,
    "WEEKLY_OFF": 4,
    "MISSING_PUNCH": 1,
    "IN_PROGRESS": 1
  },
  "totalDays": 28,
  "presentDays": 20.5,
  "lateDays": 3,
  "weeklyOffWorkedDays": 0,
  "workedMinutes": 9800,
  "lateMinutes": 45,
  "earlyLeaveMinutes": 240
}
```

`employee` has the same fields as in the attendance object. `presentDays` counts each `HALF_DAY` as 0.5.

### Own attendance

Any logged-in user linked to an employee can call these.

| Method | URL | Query |
|---|---|---|
| GET | `/attendance/me` | Same as the list, without `employeeId` and `departmentId` |
| GET | `/attendance/me/summary` | `month`, or `from` and `to` |

`/attendance/me/summary` returns one summary object with `from` and `to` added. It returns zero totals when there are no records. Both return `404` when the login is not linked to an employee.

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
| Duplicate shift name or code | `409` |
| Change timing of an assigned shift | `409` |
| Deactivate a shift used by an active employee | `409` |
| Punch without timezone | `422` |
| Duplicate punch, inactive employee, or no shift for the punch | `409` |
| Attendance for a future date or too long a range | `422` |
| Calculate attendance for an employee without a shift | `409` |

## Suggested screens

1. Designations table with search, active filter, create, edit, and deactivate.
2. Employee form with department, designation, and reporting-manager dropdowns loaded from the active lists.
3. Optional login section on the employee form: role and temporary password.
4. Employee table with search and filters for department, designation, and active status.
5. Employee detail with a button to create a login when `user` is `null`.
6. Shifts table with create, edit, and deactivate.
7. Shift section on the employee detail: current shift, assign or change shift, and history.
8. Punches table with employee and date filters, plus a test-punch form for ADMIN and HR.
9. Attendance table with date, department, employee, and status filters, and a calculate button.
10. Monthly attendance summary.
11. My attendance page for employees.

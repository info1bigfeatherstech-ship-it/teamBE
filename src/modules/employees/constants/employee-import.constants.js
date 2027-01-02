const { EMPLOYMENT_TYPES } = require('./employees.constants');

const IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024;
const IMPORT_MAX_ROWS = 500;
const IMPORT_MAX_COLUMNS = 50;
const IMPORT_MAX_CELL_LENGTH = 500;
const IMPORT_MAX_UNZIPPED_BYTES = 20 * 1024 * 1024;
const IMPORT_MAX_ZIP_ENTRIES = 500;
const IMPORT_MAX_SHEET_CELLS = 100000;
const IMPORT_TRANSACTION_TIMEOUT_MS = 30000;
const IMPORT_FORMATS = ['xlsx', 'csv'];
const IMPORT_FILE_FIELD = 'file';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_MIME = 'text/csv; charset=utf-8';

const IMPORT_COLUMNS = [
  'employeeCode',
  'firstName',
  'lastName',
  'email',
  'phone',
  'departmentCode',
  'designationCode',
  'reportingManagerCode',
  'dateOfJoining',
  'employmentType',
];
const IMPORT_OPTIONAL_COLUMNS = ['phone', 'reportingManagerCode'];

/** Aliases are compared after lowercasing and removing everything except letters and digits. */
const IMPORT_HEADER_ALIASES = {
  employeeCode: ['empcode', 'employeecode', 'code', 'employeeid', 'empid', 'employeeno', 'empno', 'employeenumber'],
  firstName: ['fname', 'givenname'],
  lastName: ['lname', 'surname', 'familyname'],
  email: ['emailaddress', 'emailid', 'mail', 'workemail', 'officialemail'],
  phone: ['phonenumber', 'phoneno', 'mobile', 'mobilenumber', 'mobileno', 'contactnumber', 'contactno'],
  departmentCode: ['department', 'dept', 'deptcode'],
  designationCode: ['designation', 'desigcode'],
  reportingManagerCode: ['reportingmanager', 'managercode', 'manager', 'reportsto', 'reportingmanageremployeecode'],
  dateOfJoining: ['doj', 'joiningdate', 'joindate', 'datejoined'],
  employmentType: ['employeetype', 'emptype'],
};

const IMPORT_EXAMPLE_ROW = {
  employeeCode: 'EMP001',
  firstName: 'Asha',
  lastName: 'Verma',
  email: 'asha.verma@example.com',
  phone: '9876543210',
  departmentCode: 'ENGINEERING',
  designationCode: 'SOFTWARE_ENGINEER',
  reportingManagerCode: '',
  dateOfJoining: '2026-04-01',
  employmentType: EMPLOYMENT_TYPES[0],
};

module.exports = {
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_CELL_LENGTH,
  IMPORT_MAX_UNZIPPED_BYTES,
  IMPORT_MAX_ZIP_ENTRIES,
  IMPORT_MAX_SHEET_CELLS,
  IMPORT_TRANSACTION_TIMEOUT_MS,
  IMPORT_FORMATS,
  IMPORT_FILE_FIELD,
  XLSX_MIME,
  CSV_MIME,
  IMPORT_COLUMNS,
  IMPORT_OPTIONAL_COLUMNS,
  IMPORT_HEADER_ALIASES,
  IMPORT_EXAMPLE_ROW,
};

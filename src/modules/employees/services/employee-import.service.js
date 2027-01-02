const crypto = require('crypto');
const employeesService = require('./employees.service');
const importModel = require('../models/employee-import.model');
const logger = require('../../../config/logger');
const { AppError, ValidationError } = require('../../../common/errors/AppError');
const { createEmployeeSchema } = require('../validators/employees.validator');
const { MAX_MANAGER_CHAIN, EMPLOYEE_CODE_REGEX } = require('../constants/employees.constants');
const { IMPORT_MAX_CELL_LENGTH } = require('../constants/employee-import.constants');
const { parseImportFile, buildTemplate } = require('../utils/import-file');
const { toDateOnly } = require('../../shifts/utils/shift-time');

const FIELD_SCHEMAS = createEmployeeSchema.shape.body.shape;
const DIRECT_FIELDS = ['employeeCode', 'firstName', 'lastName', 'email', 'phone', 'dateOfJoining', 'employmentType'];
const LOOKUPS = [
  { field: 'departmentCode', target: 'departmentId', label: 'Department', key: 'departments' },
  { field: 'designationCode', target: 'designationId', label: 'Designation', key: 'designations' },
];
const LOOKUP_CODE_REGEX = /^[A-Z0-9_-]{1,50}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const issueMessage = (issue) => (issue.input === undefined ? 'This field is required' : undefined);

/** Accepts an unformatted Excel serial date in the range 1950-2100. */
function serialToDate(serial, date1904) {
  if (serial < 18000 || serial > 73051) {
    return null;
  }
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(epoch + Math.floor(serial) * DAY_MS).toISOString().slice(0, 10);
}

function normalize(field, cell, date1904) {
  if (!cell) {
    return undefined;
  }
  if (field === 'employmentType') {
    return cell.text.toUpperCase().replace(/[\s-]+/g, '_');
  }
  if (field === 'dateOfJoining' && cell.number !== undefined) {
    return serialToDate(cell.number, date1904) || cell.text;
  }
  return cell.text;
}

function parseRow({ row, values, errors }, date1904) {
  const entry = { row, id: crypto.randomUUID(), data: {}, codes: {}, errors: [] };
  const addError = (field, message) => entry.errors.push({ row, field, message });
  entry.addError = addError;
  const failed = new Set();
  for (const { field, message } of errors) {
    failed.add(field);
    addError(field, message);
  }
  for (const [field, cell] of Object.entries(values)) {
    if (cell.text.length > IMPORT_MAX_CELL_LENGTH) {
      failed.add(field);
      addError(field, `Value must be at most ${IMPORT_MAX_CELL_LENGTH} characters`);
    } else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(cell.text)) {
      failed.add(field);
      addError(field, 'Value contains invalid characters');
    }
  }

  for (const field of DIRECT_FIELDS) {
    if (failed.has(field)) {
      continue;
    }
    const result = FIELD_SCHEMAS[field].safeParse(normalize(field, values[field], date1904), { error: issueMessage });
    if (result.success) {
      entry.data[field] = result.data;
    } else {
      addError(field, result.error.issues[0].message);
    }
  }

  for (const { field, label } of LOOKUPS) {
    if (failed.has(field)) {
      continue;
    }
    const code = values[field]?.text.toUpperCase();
    if (!code) {
      addError(field, 'This field is required');
    } else if (!LOOKUP_CODE_REGEX.test(code)) {
      addError(field, `${label} code is not valid`);
    } else {
      entry.codes[field] = code;
    }
  }

  if (!failed.has('reportingManagerCode') && values.reportingManagerCode) {
    const code = values.reportingManagerCode.text.toUpperCase();
    if (EMPLOYEE_CODE_REGEX.test(code)) {
      entry.codes.reportingManagerCode = code;
    } else {
      addError('reportingManagerCode', 'Reporting manager code is not a valid employee code');
    }
  }
  return entry;
}

const collect = (entries, pick) => [...new Set(entries.map(pick).filter(Boolean))];

class EmployeeImportService {
  getTemplate(format) {
    return buildTemplate(format);
  }

  checkDuplicates(entries, existing) {
    const checks = [
      { field: 'employeeCode', label: 'Employee code' },
      { field: 'email', label: 'Employee email' },
    ];
    for (const { field, label } of checks) {
      const taken = new Set(existing.map((employee) => employee[field]));
      const firstRow = new Map();
      for (const entry of entries) {
        const value = entry.data[field];
        if (!value) {
          continue;
        }
        if (firstRow.has(value)) {
          entry.addError(field, `${label} '${value}' is also used on row ${firstRow.get(value)}`);
        } else {
          firstRow.set(value, entry.row);
        }
        if (taken.has(value)) {
          entry.addError(field, `${label} '${value}' already exists`);
        }
      }
    }
  }

  checkLookups(entries, references) {
    for (const { field, target, label, key } of LOOKUPS) {
      const byCode = new Map(references[key].map((record) => [record.code, record]));
      for (const entry of entries) {
        const code = entry.codes[field];
        if (!code) {
          continue;
        }
        const record = byCode.get(code);
        if (!record) {
          entry.addError(field, `${label} '${code}' not found`);
        } else if (!record.isActive) {
          entry.addError(field, `Cannot assign an inactive ${label.toLowerCase()}`);
        } else {
          entry.data[target] = record.id;
        }
      }
    }
  }

  /** Runs the same manager rules as single creation, once per existing manager. */
  async existingManagerError(managerId, cache) {
    if (!cache.has(managerId)) {
      try {
        await employeesService.assertReportingManager(managerId);
        cache.set(managerId, null);
      } catch (error) {
        if (!(error instanceof AppError) || error.statusCode >= 500) {
          throw error;
        }
        cache.set(managerId, error.message);
      }
    }
    return cache.get(managerId);
  }

  async checkManagers(entries, existing) {
    const field = 'reportingManagerCode';
    const existingByCode = new Map(existing.map((employee) => [employee.employeeCode, employee]));
    const inFile = new Map();
    for (const entry of entries) {
      if (entry.data.employeeCode && !inFile.has(entry.data.employeeCode)) {
        inFile.set(entry.data.employeeCode, entry);
      }
    }

    const cache = new Map();
    for (const entry of entries) {
      const code = entry.codes[field];
      if (!code) {
        continue;
      }
      if (code === entry.data.employeeCode) {
        entry.addError(field, 'An employee cannot report to themselves');
      } else if (existingByCode.has(code)) {
        const manager = existingByCode.get(code);
        const message = await this.existingManagerError(manager.id, cache);
        if (message) {
          entry.addError(field, message);
        } else {
          entry.data.reportingManagerId = manager.id;
        }
      } else if (inFile.has(code)) {
        entry.manager = inFile.get(code);
        entry.data.reportingManagerId = entry.manager.id;
      } else {
        entry.addError(field, `Reporting manager '${code}' not found`);
      }
    }

    for (const entry of entries) {
      const seen = new Set([entry]);
      let depth = 0;
      for (let current = entry.manager; current; current = current.manager) {
        if (seen.has(current)) {
          entry.addError(field, 'Reporting manager would create a cycle');
          break;
        }
        seen.add(current);
        depth += 1;
        if (depth >= MAX_MANAGER_CHAIN) {
          entry.addError(field, 'Reporting manager chain is too deep');
          break;
        }
      }
      entry.depth = depth;
    }
  }

  async validateRows(rows, date1904) {
    const entries = rows.map((row) => parseRow(row, date1904));
    const references = await importModel.findReferences({
      employeeCodes: [
        ...new Set([
          ...collect(entries, (entry) => entry.data.employeeCode),
          ...collect(entries, (entry) => entry.codes.reportingManagerCode),
        ]),
      ],
      emails: collect(entries, (entry) => entry.data.email),
      departmentCodes: collect(entries, (entry) => entry.codes.departmentCode),
      designationCodes: collect(entries, (entry) => entry.codes.designationCode),
    });
    this.checkDuplicates(entries, references.employees);
    this.checkLookups(entries, references);
    await this.checkManagers(entries, references.employees);
    return entries;
  }

  toBatches(entries) {
    const batches = [];
    for (const { id, data, depth } of entries) {
      batches[depth] = batches[depth] || [];
      batches[depth].push({
        id,
        employeeCode: data.employeeCode,
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        phone: data.phone || null,
        departmentId: data.departmentId,
        designationId: data.designationId,
        reportingManagerId: data.reportingManagerId || null,
        dateOfJoining: toDateOnly(data.dateOfJoining),
        employmentType: data.employmentType,
      });
    }
    return batches.filter(Boolean);
  }

  async importEmployees(file, { dryRun = false } = {}, actor) {
    const { rows, date1904 } = await parseImportFile(file);
    const entries = await this.validateRows(rows, date1904);
    const errors = entries.flatMap((entry) => entry.errors);
    const invalidRows = entries.filter((entry) => entry.errors.length > 0).length;
    const summary = {
      dryRun,
      valid: errors.length === 0,
      totalRows: entries.length,
      validRows: entries.length - invalidRows,
      invalidRows,
      errorCount: errors.length,
      importedCount: 0,
      errors,
    };

    if (dryRun) {
      return { ...summary, employees: [] };
    }
    if (errors.length > 0) {
      throw new ValidationError(`Import failed with ${errors.length} error(s). Nothing was saved`, summary);
    }

    const importedCount = await importModel.insertAll(this.toBatches(entries));
    logger.info('Employees imported', { companyId: actor.companyId, actorId: actor.id, count: importedCount });
    return { ...summary, importedCount, employees: entries };
  }
}

module.exports = new EmployeeImportService();

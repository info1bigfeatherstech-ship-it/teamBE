function toDateOnly(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

function person(employee) {
  if (!employee) {
    return null;
  }

  return {
    id: employee.id,
    employeeCode: employee.employeeCode,
    firstName: employee.firstName,
    lastName: employee.lastName,
    fullName: `${employee.firstName} ${employee.lastName}`.trim(),
    isActive: employee.isActive,
  };
}

function lookup(record) {
  if (!record) {
    return null;
  }

  return {
    id: record.id,
    name: record.name,
    code: record.code,
    isActive: record.isActive,
  };
}

function one(employee) {
  if (!employee) {
    return null;
  }

  return {
    id: employee.id,
    employeeCode: employee.employeeCode,
    firstName: employee.firstName,
    lastName: employee.lastName,
    fullName: `${employee.firstName} ${employee.lastName}`.trim(),
    email: employee.email,
    phone: employee.phone,
    dateOfJoining: toDateOnly(employee.dateOfJoining),
    employmentType: employee.employmentType,
    isActive: employee.isActive,
    department: lookup(employee.department),
    designation: lookup(employee.designation),
    reportingManager: person(employee.reportingManager),
    currentShift: employee.shiftAssignments?.[0]
      ? {
          assignmentId: employee.shiftAssignments[0].id,
          effectiveFrom: toDateOnly(employee.shiftAssignments[0].effectiveFrom),
          id: employee.shiftAssignments[0].shift.id,
          name: employee.shiftAssignments[0].shift.name,
          code: employee.shiftAssignments[0].shift.code,
          startTime: employee.shiftAssignments[0].shift.startTime,
          endTime: employee.shiftAssignments[0].shift.endTime,
          crossesMidnight: employee.shiftAssignments[0].shift.crossesMidnight,
        }
      : null,
    user: employee.user
      ? {
          id: employee.user.id,
          email: employee.user.email,
          isActive: employee.user.isActive,
          mustChangePassword: employee.user.mustChangePassword,
          role: employee.user.role,
        }
      : null,
    createdAt: employee.createdAt,
    updatedAt: employee.updatedAt,
  };
}

function many(employees = []) {
  return employees.map(one);
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

function importResult(result) {
  return {
    dryRun: result.dryRun,
    valid: result.valid,
    totalRows: result.totalRows,
    validRows: result.validRows,
    invalidRows: result.invalidRows,
    errorCount: result.errorCount,
    importedCount: result.importedCount,
    errors: result.errors.map(({ row, field, message }) => ({ row, field, message })),
    employees: result.employees.map(({ row, id, data }) => ({
      row,
      id,
      employeeCode: data.employeeCode,
      fullName: `${data.firstName} ${data.lastName}`.trim(),
      email: data.email,
    })),
  };
}

module.exports = {
  importResult,
  one,
  many,
  status,
};

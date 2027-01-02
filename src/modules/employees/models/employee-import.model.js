const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');
const { requireCompanyId } = require('../../../common/tenant/context');
const { IMPORT_TRANSACTION_TIMEOUT_MS } = require('../constants/employee-import.constants');

const lookupSelect = { id: true, code: true, isActive: true };
const unique = (values) => [...new Set(values)];
const CHANGED_MESSAGE = 'Employee data changed during the import. Nothing was saved. Please try again';

function isWriteRace(error) {
  const code = error?.code;
  return (
    ['P2034', '40P01', '40001'].includes(code) ||
    ['40P01', '40001'].includes(error?.meta?.code) ||
    /deadlock detected/i.test(error?.message || '')
  );
}

function assertAllActive(rows, ids) {
  if (rows.length !== ids.length || rows.some((row) => !row.isActive)) {
    throw new ConflictError(CHANGED_MESSAGE);
  }
}

class EmployeeImportModel {
  get db() {
    return getRequiredPrisma();
  }

  async findReferences({ employeeCodes, emails, departmentCodes, designationCodes }) {
    const companyId = requireCompanyId();
    try {
      const [employees, departments, designations] = await Promise.all([
        this.db.employee.findMany({
          where: { companyId, OR: [{ employeeCode: { in: employeeCodes } }, { email: { in: emails } }] },
          select: { id: true, employeeCode: true, email: true, isActive: true },
        }),
        this.db.department.findMany({ where: { companyId, code: { in: departmentCodes } }, select: lookupSelect }),
        this.db.designation.findMany({ where: { companyId, code: { in: designationCodes } }, select: lookupSelect }),
      ]);
      return { employees, departments, designations };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to check imported employees');
    }
  }

  /** Inserts every batch atomically. Batches arrive with managers before their reports. */
  async insertAll(batches) {
    const companyId = requireCompanyId();
    const rows = batches.flat();
    const newIds = new Set(rows.map((row) => row.id));
    // Same keys as lockEmail, taken in one statement and in a fixed order.
    const emailKeys = rows.map((row) => `email:${companyId}:${row.email.toLowerCase()}`).sort();
    const departmentIds = unique(rows.map((row) => row.departmentId));
    const designationIds = unique(rows.map((row) => row.designationId));
    const managerIds = unique(rows.map((row) => row.reportingManagerId).filter((id) => id && !newIds.has(id)));

    try {
      return await this.db.$transaction(
        async (tx) => {
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(k, 0))
            FROM (SELECT k FROM unnest(${emailKeys}::text[]) AS k ORDER BY k) AS ordered
          `;
          assertAllActive(
            await tx.$queryRaw`
              SELECT id, is_active AS "isActive" FROM departments
              WHERE id = ANY(${departmentIds}::uuid[]) AND company_id = ${companyId}::uuid
              ORDER BY id FOR UPDATE
            `,
            departmentIds
          );
          assertAllActive(
            await tx.$queryRaw`
              SELECT id, is_active AS "isActive" FROM designations
              WHERE id = ANY(${designationIds}::uuid[]) AND company_id = ${companyId}::uuid
              ORDER BY id FOR UPDATE
            `,
            designationIds
          );
          if (managerIds.length > 0) {
            assertAllActive(
              await tx.$queryRaw`
                SELECT id, is_active AS "isActive" FROM employees
                WHERE id = ANY(${managerIds}::uuid[]) AND company_id = ${companyId}::uuid
                ORDER BY id FOR SHARE
              `,
              managerIds
            );
          }

          let count = 0;
          for (const batch of batches) {
            const result = await tx.employee.createMany({
              data: batch.map((row) => ({ ...row, companyId })),
            });
            count += result.count;
          }
          return count;
        },
        { timeout: IMPORT_TRANSACTION_TIMEOUT_MS, maxWait: 10000 }
      );
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError(
          'An employee code or email in this file was just taken. Nothing was saved. Please try again'
        );
      }
      if (isWriteRace(error)) {
        throw new ConflictError(CHANGED_MESSAGE);
      }
      throw mapPrismaError(error, 'Failed to import employees');
    }
  }
}

module.exports = new EmployeeImportModel();

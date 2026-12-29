const { ConflictError } = require('../../../common/errors/AppError');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { getRequiredPrisma } = require('../../../config/database');
const { monthRange } = require('../../attendance/utils/attendance-calculator');

function monthOf(dateOnly) {
  return dateOnly.slice(0, 7);
}

function monthsBetween(from, to) {
  const months = [];
  let cursor = monthOf(from);
  const last = monthOf(to);
  while (cursor <= last) {
    months.push(cursor);
    const [year, month] = cursor.split('-').map(Number);
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;
    cursor = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  }
  return months;
}

async function ensureMonthRow(tx, companyId, month) {
  await tx.$executeRaw`
    INSERT INTO attendance_months (id, company_id, month, status, created_at, updated_at)
    VALUES (gen_random_uuid(), ${companyId}::uuid, ${month}, 'OPEN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (company_id, month) DO NOTHING
  `;
}

async function lockMonths(tx, companyId, months, mode) {
  if (!companyId) {
    throw new ConflictError('Company is required to lock an attendance month');
  }
  const unique = [...new Set(months)].sort();
  const rows = [];
  for (const month of unique) {
    await ensureMonthRow(tx, companyId, month);
    const [row] =
      mode === 'update'
        ? await tx.$queryRaw`
            SELECT id, month, status FROM attendance_months
            WHERE company_id = ${companyId}::uuid AND month = ${month}
            FOR UPDATE
          `
        : await tx.$queryRaw`
            SELECT id, month, status FROM attendance_months
            WHERE company_id = ${companyId}::uuid AND month = ${month}
            FOR SHARE
          `;
    if (!row) {
      throw new ConflictError(`Month ${month} could not be locked`);
    }
    rows.push(row);
  }
  return rows;
}

async function closedMonthsIn(tx, companyId, from, to) {
  const months = monthsBetween(from, to);
  if (months.length === 0) {
    return [];
  }
  const rows = await tx.attendanceMonth.findMany({
    where: { companyId, month: { in: months }, status: 'CLOSED' },
    select: { month: true },
  });
  return rows.map((row) => row.month).sort();
}

async function assertMonthsOpen(tx, companyId, from, to) {
  const rows = await lockMonths(tx, companyId, monthsBetween(from, to), 'share');
  const closed = rows.filter((row) => row.status === 'CLOSED').map((row) => row.month);
  if (closed.length > 0) {
    throw new ConflictError(`Month ${closed.join(', ')} is closed`, { months: closed });
  }
}

async function assertDateOpen(tx, companyId, dateOnly) {
  await assertMonthsOpen(tx, companyId, dateOnly, dateOnly);
}

async function findClosedMonths(companyId, from, to) {
  try {
    const months = monthsBetween(from, to);
    if (months.length === 0) {
      return [];
    }
    const rows = await getRequiredPrisma().attendanceMonth.findMany({
      where: { companyId, month: { in: months }, status: 'CLOSED' },
      select: { month: true },
    });
    return rows.map((row) => row.month).sort();
  } catch (error) {
    throw mapPrismaError(error, 'Failed to check closed months');
  }
}

function rangeOf(month) {
  return monthRange(month);
}

module.exports = {
  monthOf,
  monthsBetween,
  lockMonths,
  closedMonthsIn,
  assertMonthsOpen,
  assertDateOpen,
  findClosedMonths,
  rangeOf,
};

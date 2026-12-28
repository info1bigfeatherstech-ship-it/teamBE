const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { revokeUserSessions } = require('../../../common/security/session');
const { lockEmail } = require('../../../common/utils/email-lock');
const { ConflictError, NotFoundError } = require('../../../common/errors/AppError');

const IDENTITY_FIELDS = ['email', 'firstName', 'lastName'];

const userInclude = {
  role: true,
  employee: { select: { id: true, employeeCode: true, isActive: true } },
};

async function assertEmailFreeOfEmployee(tx, email) {
  const employee = await tx.employee.findUnique({
    where: { email },
    select: { id: true, employeeCode: true, userId: true },
  });
  if (!employee) {
    return;
  }
  const hint = employee.userId
    ? 'This employee already has a login'
    : `Create the login with POST /employees/${employee.id}/login`;
  throw new ConflictError(`Email '${email}' belongs to employee ${employee.employeeCode}. ${hint}`, {
    employeeId: employee.id,
    employeeCode: employee.employeeCode,
  });
}

class UsersModel {
  get db() {
    return getRequiredPrisma();
  }

  /** Creates a standalone login. Employee logins are created through the employees module. */
  async create(data) {
    try {
      return await this.db.$transaction(async (tx) => {
        await lockEmail(tx, data.email);
        await assertEmailFreeOfEmployee(tx, data.email);
        return tx.user.create({ data, include: userInclude });
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError(`User email '${data.email}' already exists`);
      }
      throw mapPrismaError(error, 'Failed to create user');
    }
  }

  async findById(id) {
    try {
      return await this.db.user.findUnique({
        where: { id },
        include: userInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user');
    }
  }

  async findByEmail(email) {
    try {
      return await this.db.user.findUnique({
        where: { email },
        include: userInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user by email');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.user.findMany({ where, skip, take, orderBy, include: userInclude }),
        this.db.user.count({ where }),
      ]);

      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list users');
    }
  }

  /**
   * Applies an admin update under the user row lock.
   * Name and email of a linked user belong to the employee record.
   */
  async updateAccount(id, changes, endSessionsReason = null) {
    try {
      return await this.db.$transaction(async (tx) => {
        if (changes.email !== undefined) {
          await lockEmail(tx, changes.email);
        }
        const [locked] = await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
        if (!locked) {
          throw new NotFoundError('User not found');
        }
        const current = await tx.user.findUnique({ where: { id }, include: userInclude });
        const data = { ...changes };

        for (const field of IDENTITY_FIELDS) {
          if (data[field] === undefined) {
            continue;
          }
          if (data[field] === current[field]) {
            delete data[field];
          } else if (current.employee) {
            throw new ConflictError(
              `This user is linked to employee ${current.employee.employeeCode}. Change name and email on the employee record`,
              { employeeId: current.employee.id, field }
            );
          }
        }

        if (data.email !== undefined) {
          await assertEmailFreeOfEmployee(tx, data.email);
        }
        if (data.isActive === true && !current.isActive && current.employee && !current.employee.isActive) {
          throw new ConflictError(
            `Reactivate employee ${current.employee.employeeCode} to restore this login`,
            { employeeId: current.employee.id }
          );
        }

        const user = Object.keys(data).length
          ? await tx.user.update({ where: { id }, data, include: userInclude })
          : current;
        if (endSessionsReason) {
          await revokeUserSessions(tx, id, endSessionsReason);
        }
        return user;
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError(`User email '${changes.email}' already exists`);
      }
      throw mapPrismaError(error, 'Failed to update user');
    }
  }

  /** Applies a change that must also log the user out everywhere, as one unit. */
  async updateByIdAndEndSessions(id, data, reason) {
    try {
      return await this.db.$transaction(async (tx) => {
        const user = await tx.user.update({ where: { id }, data, include: userInclude });
        await revokeUserSessions(tx, id, reason);
        return user;
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update user');
    }
  }

  async countActiveAdmins(adminRoleId) {
    try {
      return await this.db.user.count({
        where: {
          roleId: adminRoleId,
          isActive: true,
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count admin users');
    }
  }
}

module.exports = new UsersModel();

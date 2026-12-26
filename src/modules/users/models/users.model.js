const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { revokeUserSessions } = require('../../../common/security/session');

const userInclude = {
  role: true,
};

class UsersModel {
  get db() {
    return getRequiredPrisma();
  }

  async create(data) {
    try {
      return await this.db.user.create({
        data,
        include: userInclude,
      });
    } catch (error) {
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

  async updateById(id, data) {
    try {
      return await this.db.user.update({
        where: { id },
        data,
        include: userInclude,
      });
    } catch (error) {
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

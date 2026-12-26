const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');

class AuthModel {
  get db() {
    return getRequiredPrisma();
  }

  async findUserByEmail(email) {
    try {
      return await this.db.user.findUnique({
        where: { email },
        include: { role: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user for login');
    }
  }

  async findUserById(id) {
    try {
      return await this.db.user.findUnique({
        where: { id },
        include: { role: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user');
    }
  }

  async updateUser(id, data) {
    try {
      return await this.db.user.update({
        where: { id },
        data,
        include: { role: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update user auth state');
    }
  }

  async createRefreshToken(data) {
    try {
      return await this.db.refreshToken.create({ data });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to store refresh token');
    }
  }

  async findRefreshTokenByHash(tokenHash) {
    try {
      return await this.db.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            include: { role: true },
          },
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch refresh token');
    }
  }

  async updateRefreshToken(id, data) {
    try {
      return await this.db.refreshToken.update({
        where: { id },
        data,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update refresh token');
    }
  }

  async revokeAllUserRefreshTokens(userId) {
    try {
      return await this.db.refreshToken.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to revoke refresh tokens');
    }
  }
}

module.exports = new AuthModel();

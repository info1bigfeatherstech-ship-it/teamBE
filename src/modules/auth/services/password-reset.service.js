const crypto = require('crypto');
const authModel = require('../models/auth.model');
const passwordResetModel = require('../models/password-reset.model');
const mailView = require('../views/password-reset.mail');
const env = require('../../../config/env');
const logger = require('../../../config/logger');
const mailer = require('../../../common/mail/mailer');
const { hashPassword } = require('../../../common/security/password');
const { hashToken } = require('../../../common/security/token');
const { SESSION_END_REASONS } = require('../../../common/security/session');
const { AppError } = require('../../../common/errors/AppError');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');
const { runWithRlsBypass } = require('../../../common/tenant/context');

const TOKEN_BYTES = 32;
const TOKEN_REGEX = /^[a-f0-9]{64}$/;
const MAX_PENDING_TASKS = 500;
const INVALID_TOKEN_CODE = 'INVALID_RESET_TOKEN';

const pending = new Set();

function logError(message, meta) {
  try {
    logger.error(message, meta);
  } catch {
    // Background work must never surface an error.
  }
}

/** Runs work after the response. Failures are logged and swallowed. */
function runInBackground(name, task) {
  if (pending.size >= MAX_PENDING_TASKS) {
    logError(`${name} dropped: too many pending tasks`);
    return;
  }
  const job = new Promise((resolve) => setImmediate(resolve))
    .then(task)
    .catch((error) => logError(`${name} failed`, { reason: error?.message, code: error?.code }))
    .finally(() => pending.delete(job));
  pending.add(job);
}

function invalidTokenError() {
  return new AppError(
    'This password reset link is invalid or has expired. Please request a new one.',
    HTTP_STATUS.BAD_REQUEST,
    null,
    INVALID_TOKEN_CODE
  );
}

function canLogLink() {
  return env.isDevelopment && !env.isProduction;
}

class PasswordResetService {
  /** Returns immediately so response time is the same for every account. */
  requestReset({ companyCode, email }, meta = {}) {
    runInBackground('Forgot password', () => this.issueReset({ companyCode, email }, meta));
  }

  async issueReset({ companyCode, email }, meta) {
    const missing = mailer.missingMailConfig();
    const logOnly = missing.length > 0 && canLogLink();

    if ((missing.length > 0 && !logOnly) || !env.mail.appUrl) {
      const settings = env.mail.appUrl ? missing : [...missing, 'APP_URL'];
      logError('Password reset is unavailable: configuration is incomplete', { missing: settings.join(', ') });
      return;
    }

    const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
    const issued = await runWithRlsBypass(async () => {
      let user = null;
      if (companyCode) {
        const company = await authModel.findCompanyByCode(companyCode);
        user = company?.isActive ? await authModel.findCompanyUser(company.id, email) : null;
      } else {
        user = await authModel.findPlatformUser(email);
      }
      if (!user?.isActive) {
        return null;
      }
      return passwordResetModel.issueToken({
        userId: user.id,
        email,
        tokenHash: hashToken(token),
        createdByIp: meta.ip?.slice(0, 64) || null,
        ...env.passwordReset,
      });
    });

    if (!issued) {
      return;
    }
    if (issued.skipped) {
      logger.info('Password reset request skipped', { reason: issued.skipped });
      return;
    }

    const link = `${env.mail.appUrl}/reset-password?token=${token}`;

    if (logOnly) {
      logger.info('SMTP is not configured. Development password reset link', { to: email, link });
      return;
    }

    try {
      await mailer.sendMail(mailView.resetLinkMail(issued.user, link, env.passwordReset.expiresInMs));
    } catch (error) {
      await runWithRlsBypass(() => passwordResetModel.invalidateToken(issued.token.id));
      throw error;
    }
    logger.info('Password reset link sent', { userId: issued.user.id });
  }

  async resetPassword({ token, newPassword }) {
    if (!TOKEN_REGEX.test(token)) {
      throw invalidTokenError();
    }

    const result = await runWithRlsBypass(async () => {
      const stored = await passwordResetModel.findTokenByHash(hashToken(token));
      // Checked before hashing so junk tokens cost no bcrypt work.
      if (!passwordResetModel.isTokenUsable(stored)) {
        return null;
      }
      return passwordResetModel.consumeToken({
        tokenId: stored.id,
        userId: stored.userId,
        passwordHash: await hashPassword(newPassword),
        reason: SESSION_END_REASONS.PASSWORD_RESET,
      });
    });

    if (!result) {
      throw invalidTokenError();
    }

    logger.info('Password reset by email link', { userId: result.user.id });
    runInBackground('Password changed email', async () => {
      if (!mailer.isMailConfigured()) {
        logger.warn('Password changed email skipped: mail is not configured', { userId: result.user.id });
        return;
      }
      await mailer.sendMail(mailView.passwordChangedMail(result.user, result.changedAt));
    });
  }

  /** Waits for background work, for tests and orderly shutdown. */
  async flush() {
    while (pending.size > 0) {
      await Promise.allSettled([...pending]);
    }
  }
}

module.exports = new PasswordResetService();

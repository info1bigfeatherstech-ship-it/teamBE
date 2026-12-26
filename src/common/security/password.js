const crypto = require('crypto');
const bcrypt = require('bcrypt');

const SALT_ROUNDS = 12;

let placeholderHash = null;

async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

async function comparePassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * Spends the same time as a real comparison, so response time does not reveal
 * whether an account exists.
 */
async function simulatePasswordCheck(plainPassword) {
  placeholderHash = placeholderHash || hashPassword(crypto.randomBytes(16).toString('hex'));
  await bcrypt.compare(plainPassword, await placeholderHash);
}

module.exports = {
  hashPassword,
  comparePassword,
  simulatePasswordCheck,
};

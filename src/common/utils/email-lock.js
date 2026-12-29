/**
 * Serializes writes that claim the same email in the users and employees tables.
 * Take this lock before any row lock in the transaction.
 */
async function lockEmail(tx, email, companyId) {
  const scope = companyId || 'platform';
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email:${scope}:${email.toLowerCase()}`}, 0))`;
}

module.exports = { lockEmail };

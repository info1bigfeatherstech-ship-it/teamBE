function one(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    role: user.role
      ? {
          id: user.role.id,
          name: user.role.name,
          code: user.role.code,
        }
      : null,
    company: user.company
      ? {
          id: user.company.id,
          name: user.company.name,
          code: user.company.code,
          timezone: user.company.timezone,
        }
      : null,
    // Auth responses do not load the employee relation.
    ...(user.employee !== undefined ? { employee: user.employee } : {}),
  };
}

function many(users = []) {
  return users.map(one);
}

module.exports = {
  one,
  many,
};

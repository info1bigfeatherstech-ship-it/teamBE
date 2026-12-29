function one(company) {
  if (!company) {
    return null;
  }

  return {
    id: company.id,
    name: company.name,
    code: company.code,
    timezone: company.timezone,
    isActive: company.isActive,
    createdAt: company.createdAt,
    updatedAt: company.updatedAt,
  };
}

function many(companies = []) {
  return companies.map(one);
}

function created({ company, admin }) {
  return {
    company: one(company),
    admin: {
      id: admin.id,
      email: admin.email,
      firstName: admin.firstName,
      lastName: admin.lastName,
      mustChangePassword: admin.mustChangePassword,
      role: admin.role ? { id: admin.role.id, name: admin.role.name, code: admin.role.code } : null,
    },
  };
}

module.exports = {
  one,
  many,
  created,
};

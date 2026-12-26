function one(department) {
  if (!department) {
    return null;
  }

  return {
    id: department.id,
    name: department.name,
    code: department.code,
    description: department.description,
    isActive: department.isActive,
    createdAt: department.createdAt,
    updatedAt: department.updatedAt,
  };
}

function many(departments = []) {
  return departments.map(one);
}

module.exports = {
  one,
  many,
};

function one(role) {
  if (!role) {
    return null;
  }

  return {
    id: role.id,
    name: role.name,
    code: role.code,
    description: role.description,
    isSystem: role.isSystem,
    isActive: role.isActive,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

function many(roles = []) {
  return roles.map(one);
}

module.exports = {
  one,
  many,
};

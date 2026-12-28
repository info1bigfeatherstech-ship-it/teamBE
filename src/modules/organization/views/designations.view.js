function one(designation) {
  if (!designation) {
    return null;
  }

  return {
    id: designation.id,
    name: designation.name,
    code: designation.code,
    description: designation.description,
    isActive: designation.isActive,
    createdAt: designation.createdAt,
    updatedAt: designation.updatedAt,
  };
}

function many(designations = []) {
  return designations.map(one);
}

module.exports = {
  one,
  many,
};

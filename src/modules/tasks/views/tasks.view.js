const { formatDateOnly, todayInCompany } = require('../../shifts/utils/shift-time');
const { averageProgress } = require('../utils/task-progress');

function person(user) {
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
  };
}

function employee(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    employeeCode: record.employeeCode,
    firstName: record.firstName,
    lastName: record.lastName,
    fullName: `${record.firstName} ${record.lastName}`.trim(),
    isActive: record.isActive,
    department: record.department || null,
  };
}

function project(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    isActive: record.isActive,
    manager: employee(record.managerEmployee),
    leads: (record.leads || []).map((row) => ({
      id: row.id,
      employee: employee(row.employee),
    })),
    members: (record.members || []).map((row) => ({
      id: row.id,
      employee: employee(row.employee),
      lead: employee(row.leadEmployee),
    })),
    createdBy: person(record.createdBy),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function projects(records = []) {
  return records.map(project);
}

function assignee(record) {
  return {
    id: record.id,
    status: record.status,
    progressPercent: record.progressPercent,
    employee: employee(record.employee),
    updatedAt: record.updatedAt,
  };
}

function checklistItem(record) {
  return {
    id: record.id,
    title: record.title,
    isDone: record.isDone,
    sortOrder: record.sortOrder,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function comment(record) {
  return {
    id: record.id,
    body: record.body,
    createdBy: person(record.createdBy),
    createdAt: record.createdAt,
  };
}

function proof(record) {
  return {
    id: record.id,
    url: record.url,
    label: record.label,
    createdBy: person(record.createdBy),
    createdAt: record.createdAt,
  };
}

function activity(record) {
  return {
    id: record.id,
    action: record.action,
    detail: record.detail,
    actor: person(record.actor),
    createdAt: record.createdAt,
  };
}

function isOverdue(record) {
  if (!record.dueDate || ['DONE', 'CANCELLED'].includes(record.status)) {
    return false;
  }
  return formatDateOnly(record.dueDate) < todayInCompany();
}

function task(record, { detail = false } = {}) {
  if (!record) {
    return null;
  }
  const assignees = (record.assignees || []).map(assignee);
  const payload = {
    id: record.id,
    title: record.title,
    description: record.description,
    status: record.status,
    priority: record.priority,
    assignScope: record.assignScope,
    startDate: record.startDate ? formatDateOnly(record.startDate) : null,
    dueDate: record.dueDate ? formatDateOnly(record.dueDate) : null,
    overdue: isOverdue(record),
    progressPercent: averageProgress(record.assignees || []),
    project: record.project ? { id: record.project.id, name: record.project.name, isActive: record.project.isActive } : null,
    createdBy: person(record.createdBy),
    createdByEmployee: employee(record.createdByEmployee),
    assignees,
    cancelledAt: record.cancelledAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };

  if (detail) {
    payload.checklistItems = (record.checklistItems || []).map(checklistItem);
    payload.comments = (record.comments || []).map(comment);
    payload.proofs = (record.proofs || []).map(proof);
  }

  return payload;
}

function tasks(records = []) {
  return records.map((record) => task(record));
}

function assignees(records = []) {
  return records.map(employee);
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  project,
  projects,
  task,
  tasks,
  assignee,
  checklistItem,
  comment,
  proof,
  activity,
  assignees,
  status,
};

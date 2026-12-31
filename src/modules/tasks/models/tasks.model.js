const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { scopedWhere, withCompanyId, requireCompanyId } = require('../../../common/tenant/context');
const { toDateOnly } = require('../../shifts/utils/shift-time');
const { deriveTaskStatus } = require('../utils/task-progress');

const userSelect = { id: true, email: true, firstName: true, lastName: true };
const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  isActive: true,
  departmentId: true,
  reportingManagerId: true,
  userId: true,
  department: { select: { id: true, name: true, code: true } },
  user: { select: { id: true, isActive: true, role: { select: { code: true } } } },
};

const projectInclude = {
  createdBy: { select: userSelect },
  managerEmployee: { select: employeeSelect },
  leads: {
    include: { employee: { select: employeeSelect } },
    orderBy: { createdAt: 'asc' },
  },
  members: {
    include: {
      employee: { select: employeeSelect },
      leadEmployee: { select: employeeSelect },
    },
    orderBy: { createdAt: 'asc' },
  },
};

const taskInclude = {
  project: { select: { id: true, name: true, isActive: true, managerEmployeeId: true } },
  createdBy: { select: userSelect },
  createdByEmployee: { select: employeeSelect },
  assignees: {
    include: { employee: { select: employeeSelect } },
    orderBy: { createdAt: 'asc' },
  },
};

const taskDetailInclude = {
  ...taskInclude,
  checklistItems: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  comments: {
    include: { createdBy: { select: userSelect } },
    orderBy: { createdAt: 'asc' },
  },
  proofs: {
    include: { createdBy: { select: userSelect } },
    orderBy: { createdAt: 'asc' },
  },
};

class TasksModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async findEmployee(where) {
    try {
      return await this.db.employee.findFirst({
        where: scopedWhere(where),
        select: employeeSelect,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findEmployeesByIds(ids) {
    try {
      return await this.db.employee.findMany({
        where: scopedWhere({ id: { in: ids } }),
        select: employeeSelect,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employees');
    }
  }

  async findDepartmentEmployees(departmentId) {
    try {
      return await this.db.employee.findMany({
        where: scopedWhere({ departmentId, isActive: true }),
        select: employeeSelect,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department employees');
    }
  }

  async findActiveEmployees() {
    try {
      return await this.db.employee.findMany({
        where: scopedWhere({ isActive: true }),
        select: employeeSelect,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employees');
    }
  }

  async findDepartment(id) {
    try {
      return await this.db.department.findFirst({
        where: scopedWhere({ id }),
        select: { id: true, isActive: true, name: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department');
    }
  }

  async createProject(data) {
    try {
      return await this.db.taskProject.create({
        data: withCompanyId(data),
        include: projectInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create project');
    }
  }

  async findProjectById(id) {
    try {
      return await this.db.taskProject.findFirst({
        where: scopedWhere({ id }),
        include: projectInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch project');
    }
  }

  async findProjects({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.taskProject.findMany({
          where: scoped,
          skip,
          take,
          orderBy,
          include: projectInclude,
        }),
        this.db.taskProject.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list projects');
    }
  }

  async updateProject(id, data) {
    try {
      const existing = await this.findProjectById(id);
      if (!existing) {
        return null;
      }
      const updated = await this.db.taskProject.updateMany({
        where: scopedWhere({ id }),
        data,
      });
      if (updated.count === 0) {
        return null;
      }
      return this.findProjectById(id);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update project');
    }
  }

  async listVisibleProjectIds(employeeId) {
    try {
      const [managed, leads, members] = await Promise.all([
        this.db.taskProject.findMany({
          where: scopedWhere({ managerEmployeeId: employeeId }),
          select: { id: true },
        }),
        this.db.taskProjectLead.findMany({
          where: scopedWhere({ employeeId }),
          select: { projectId: true },
        }),
        this.db.taskProjectMember.findMany({
          where: scopedWhere({ employeeId }),
          select: { projectId: true },
        }),
      ]);
      return [...new Set([...managed.map((row) => row.id), ...leads.map((row) => row.projectId), ...members.map((row) => row.projectId)])];
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch project membership');
    }
  }

  async listManagedProjectIds(employeeId) {
    try {
      const rows = await this.db.taskProject.findMany({
        where: scopedWhere({ managerEmployeeId: employeeId }),
        select: { id: true },
      });
      return rows.map((row) => row.id);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch managed projects');
    }
  }

  async listLedProjectIds(employeeId) {
    try {
      const rows = await this.db.taskProjectLead.findMany({
        where: scopedWhere({ employeeId }),
        select: { projectId: true },
      });
      return rows.map((row) => row.projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch led projects');
    }
  }

  async addProjectLead({ projectId, employeeId }) {
    try {
      await this.db.taskProjectLead.create({
        data: withCompanyId({ projectId, employeeId }),
      });
      return this.findProjectById(projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add project team lead');
    }
  }

  async removeProjectLead({ projectId, employeeId }) {
    try {
      const deleted = await this.db.taskProjectLead.deleteMany({
        where: scopedWhere({ projectId, employeeId }),
      });
      if (deleted.count === 0) {
        return null;
      }
      return this.findProjectById(projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to remove project team lead');
    }
  }

  async addProjectMember({ projectId, employeeId, leadEmployeeId }) {
    return this.addProjectMembers({ projectId, employeeIds: [employeeId], leadEmployeeId });
  }

  async addProjectMembers({ projectId, employeeIds, leadEmployeeId }) {
    try {
      await this.db.taskProjectMember.createMany({
        data: employeeIds.map((employeeId) => withCompanyId({ projectId, employeeId, leadEmployeeId })),
      });
      return this.findProjectById(projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add project member');
    }
  }

  async updateProjectMember({ projectId, employeeId, leadEmployeeId }) {
    try {
      const updated = await this.db.taskProjectMember.updateMany({
        where: scopedWhere({ projectId, employeeId }),
        data: { leadEmployeeId },
      });
      if (updated.count === 0) {
        return null;
      }
      return this.findProjectById(projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update project member');
    }
  }

  async removeProjectMember({ projectId, employeeId }) {
    try {
      const deleted = await this.db.taskProjectMember.deleteMany({
        where: scopedWhere({ projectId, employeeId }),
      });
      if (deleted.count === 0) {
        return null;
      }
      return this.findProjectById(projectId);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to remove project member');
    }
  }

  async countMembersUnderLead(projectId, leadEmployeeId) {
    try {
      return await this.db.taskProjectMember.count({
        where: scopedWhere({ projectId, leadEmployeeId }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count project members');
    }
  }

  async createTask({ task, assigneeIds, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const created = await tx.task.create({
          data: {
            ...withCompanyId(task),
            startDate: task.startDate ? toDateOnly(task.startDate) : null,
            dueDate: task.dueDate ? toDateOnly(task.dueDate) : null,
          },
        });
        if (assigneeIds.length > 0) {
          await tx.taskAssignee.createMany({
            data: assigneeIds.map((employeeId) => ({
              companyId: requireCompanyId(),
              taskId: created.id,
              employeeId,
            })),
          });
        }
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId: created.id,
            actorUserId,
            action: 'CREATED',
            detail: task.title,
          },
        });
        return tx.task.findFirst({
          where: { id: created.id, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create task');
    }
  }

  async findTaskById(id, { detail = false } = {}) {
    try {
      return await this.db.task.findFirst({
        where: scopedWhere({ id }),
        include: detail ? taskDetailInclude : taskInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch task');
    }
  }

  async findTasks({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.task.findMany({
          where: scoped,
          skip,
          take,
          orderBy,
          include: taskInclude,
        }),
        this.db.task.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list tasks');
    }
  }

  async updateTask(id, data, actorUserId, activity) {
    try {
      return await this.db.$transaction(async (tx) => {
        const existing = await tx.task.findFirst({ where: { id, companyId: requireCompanyId() } });
        if (!existing) {
          return null;
        }
        await tx.task.updateMany({
          where: { id, companyId: requireCompanyId() },
          data: {
            ...data,
            ...(data.startDate !== undefined ? { startDate: data.startDate ? toDateOnly(data.startDate) : null } : {}),
            ...(data.dueDate !== undefined ? { dueDate: data.dueDate ? toDateOnly(data.dueDate) : null } : {}),
          },
        });
        if (activity) {
          await tx.taskActivity.create({
            data: {
              companyId: requireCompanyId(),
              taskId: id,
              actorUserId,
              action: activity.action,
              detail: activity.detail,
            },
          });
        }
        return tx.task.findFirst({
          where: { id, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update task');
    }
  }

  async addAssignee({ taskId, employeeId, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.taskAssignee.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            employeeId,
          },
        });
        const assignees = await tx.taskAssignee.findMany({
          where: { taskId, companyId: requireCompanyId() },
        });
        await tx.task.updateMany({
          where: { id: taskId, companyId: requireCompanyId() },
          data: { status: deriveTaskStatus(assignees) },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'ASSIGNEE_ADDED',
            detail: employeeId,
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add assignee');
    }
  }

  async removeAssignee({ taskId, employeeId, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.taskAssignee.deleteMany({
          where: { taskId, employeeId, companyId: requireCompanyId() },
        });
        const assignees = await tx.taskAssignee.findMany({
          where: { taskId, companyId: requireCompanyId() },
        });
        await tx.task.updateMany({
          where: { id: taskId, companyId: requireCompanyId() },
          data: { status: deriveTaskStatus(assignees) },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'ASSIGNEE_REMOVED',
            detail: employeeId,
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to remove assignee');
    }
  }

  async updateAssigneeProgress({ taskId, employeeId, status, progressPercent, actorUserId, taskStatus }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.taskAssignee.updateMany({
          where: { taskId, employeeId, companyId: requireCompanyId() },
          data: { status, progressPercent },
        });
        await tx.task.updateMany({
          where: { id: taskId, companyId: requireCompanyId() },
          data: { status: taskStatus },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'PROGRESS_UPDATED',
            detail: `${status} ${progressPercent}%`,
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update progress');
    }
  }

  async addChecklistItem({ taskId, title, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const count = await tx.taskChecklistItem.count({
          where: { taskId, companyId: requireCompanyId() },
        });
        await tx.taskChecklistItem.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            title,
            sortOrder: count,
            createdByUserId: actorUserId,
          },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'CHECKLIST_ADDED',
            detail: title,
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add checklist item');
    }
  }

  async updateChecklistItem({ taskId, itemId, data }) {
    try {
      const item = await this.db.taskChecklistItem.findFirst({
        where: scopedWhere({ id: itemId, taskId }),
      });
      if (!item) {
        return null;
      }
      await this.db.taskChecklistItem.updateMany({
        where: scopedWhere({ id: itemId, taskId }),
        data,
      });
      return this.findTaskById(taskId, { detail: true });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update checklist item');
    }
  }

  async addComment({ taskId, body, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.taskComment.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            body,
            createdByUserId: actorUserId,
          },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'COMMENTED',
            detail: body.slice(0, 500),
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add comment');
    }
  }

  async addProof({ taskId, url, label, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.taskProof.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            url,
            label: label || null,
            createdByUserId: actorUserId,
          },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'PROOF_ADDED',
            detail: url.slice(0, 500),
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to add proof');
    }
  }

  async deleteProof({ taskId, proofId, actorUserId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const proof = await tx.taskProof.findFirst({
          where: { id: proofId, taskId, companyId: requireCompanyId() },
        });
        if (!proof) {
          return null;
        }
        await tx.taskProof.deleteMany({
          where: { id: proofId, taskId, companyId: requireCompanyId() },
        });
        await tx.taskActivity.create({
          data: {
            companyId: requireCompanyId(),
            taskId,
            actorUserId,
            action: 'PROOF_DELETED',
            detail: proof.url.slice(0, 500),
          },
        });
        return tx.task.findFirst({
          where: { id: taskId, companyId: requireCompanyId() },
          include: taskDetailInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to delete proof');
    }
  }

  async findActivity(taskId) {
    try {
      return await this.db.taskActivity.findMany({
        where: scopedWhere({ taskId }),
        include: { actor: { select: userSelect } },
        orderBy: { createdAt: 'asc' },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch task activity');
    }
  }
}

module.exports = new TasksModel();

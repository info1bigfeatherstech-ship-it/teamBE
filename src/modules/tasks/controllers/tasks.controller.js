const tasksService = require('../services/tasks.service');
const tasksView = require('../views/tasks.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class TasksController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await tasksService.getStatus();
    return success(res, { message: 'Tasks module is ready', data: tasksView.status(status) });
  });

  createProject = asyncHandler(async (req, res) => {
    const project = await tasksService.createProject(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Project created successfully',
      data: tasksView.project(project),
    });
  });

  listProjects = asyncHandler(async (req, res) => {
    const result = await tasksService.listProjects(req.validated.query, req.user);
    return success(res, {
      message: 'Projects fetched successfully',
      data: tasksView.projects(result.items),
      meta: result.meta,
    });
  });

  getProject = asyncHandler(async (req, res) => {
    const project = await tasksService.getProjectById(req.validated.params.id, req.user);
    return success(res, { message: 'Project fetched successfully', data: tasksView.project(project) });
  });

  addProjectLead = asyncHandler(async (req, res) => {
    const project = await tasksService.addProjectLead(req.validated.params.id, req.validated.body.employeeId, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Project team lead added successfully',
      data: tasksView.project(project),
    });
  });

  removeProjectLead = asyncHandler(async (req, res) => {
    const project = await tasksService.removeProjectLead(
      req.validated.params.id,
      req.validated.params.employeeId,
      req.user
    );
    return success(res, { message: 'Project team lead removed successfully', data: tasksView.project(project) });
  });

  addProjectMember = asyncHandler(async (req, res) => {
    const project = await tasksService.addProjectMember(req.validated.params.id, req.validated.body, req.user);
    const addedMany = Array.isArray(req.validated.body.employeeIds);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: addedMany ? 'Project members added successfully' : 'Project member added successfully',
      data: tasksView.project(project),
    });
  });

  updateProjectMember = asyncHandler(async (req, res) => {
    const project = await tasksService.updateProjectMember(
      req.validated.params.id,
      req.validated.params.employeeId,
      req.validated.body,
      req.user
    );
    return success(res, { message: 'Project member updated successfully', data: tasksView.project(project) });
  });

  removeProjectMember = asyncHandler(async (req, res) => {
    const project = await tasksService.removeProjectMember(
      req.validated.params.id,
      req.validated.params.employeeId,
      req.user
    );
    return success(res, { message: 'Project member removed successfully', data: tasksView.project(project) });
  });

  updateProject = asyncHandler(async (req, res) => {
    const project = await tasksService.updateProject(req.validated.params.id, req.validated.body, req.user);
    return success(res, { message: 'Project updated successfully', data: tasksView.project(project) });
  });

  deactivateProject = asyncHandler(async (req, res) => {
    const project = await tasksService.deactivateProject(req.validated.params.id, req.user);
    return success(res, { message: 'Project deactivated successfully', data: tasksView.project(project) });
  });

  createTask = asyncHandler(async (req, res) => {
    const task = await tasksService.createTask(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Task created successfully',
      data: tasksView.task(task, { detail: true }),
    });
  });

  listTasks = asyncHandler(async (req, res) => {
    const result = await tasksService.listTasks(req.validated.query, req.user);
    return success(res, {
      message: 'Tasks fetched successfully',
      data: tasksView.tasks(result.items),
      meta: result.meta,
    });
  });

  listOwn = asyncHandler(async (req, res) => {
    const result = await tasksService.listOwn(req.validated.query, req.user);
    return success(res, {
      message: 'Tasks fetched successfully',
      data: tasksView.tasks(result.items),
      meta: result.meta,
    });
  });

  listTeam = asyncHandler(async (req, res) => {
    const result = await tasksService.listTeam(req.validated.query, req.user);
    return success(res, {
      message: 'Team tasks fetched successfully',
      data: tasksView.tasks(result.items),
      meta: result.meta,
    });
  });

  listAssignees = asyncHandler(async (req, res) => {
    const employees = await tasksService.listAssignees(req.user, req.validated.query);
    return success(res, { message: 'Assignees fetched successfully', data: tasksView.assignees(employees) });
  });

  getTask = asyncHandler(async (req, res) => {
    const task = await tasksService.getTaskById(req.validated.params.id, req.user);
    return success(res, { message: 'Task fetched successfully', data: tasksView.task(task, { detail: true }) });
  });

  updateTask = asyncHandler(async (req, res) => {
    const task = await tasksService.updateTask(req.validated.params.id, req.validated.body, req.user);
    return success(res, { message: 'Task updated successfully', data: tasksView.task(task, { detail: true }) });
  });

  cancelTask = asyncHandler(async (req, res) => {
    const task = await tasksService.cancelTask(req.validated.params.id, req.user);
    return success(res, { message: 'Task cancelled successfully', data: tasksView.task(task, { detail: true }) });
  });

  updateProgress = asyncHandler(async (req, res) => {
    const task = await tasksService.updateProgress(req.validated.params.id, req.validated.body, req.user);
    return success(res, { message: 'Task progress updated successfully', data: tasksView.task(task, { detail: true }) });
  });

  addAssignee = asyncHandler(async (req, res) => {
    const task = await tasksService.addAssignee(req.validated.params.id, req.validated.body.employeeId, req.user);
    return success(res, { message: 'Assignee added successfully', data: tasksView.task(task, { detail: true }) });
  });

  removeAssignee = asyncHandler(async (req, res) => {
    const task = await tasksService.removeAssignee(
      req.validated.params.id,
      req.validated.params.employeeId,
      req.user
    );
    return success(res, { message: 'Assignee removed successfully', data: tasksView.task(task, { detail: true }) });
  });

  addChecklistItem = asyncHandler(async (req, res) => {
    const task = await tasksService.addChecklistItem(req.validated.params.id, req.validated.body.title, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Checklist item added successfully',
      data: tasksView.task(task, { detail: true }),
    });
  });

  updateChecklistItem = asyncHandler(async (req, res) => {
    const task = await tasksService.updateChecklistItem(
      req.validated.params.id,
      req.validated.params.itemId,
      req.validated.body,
      req.user
    );
    return success(res, { message: 'Checklist item updated successfully', data: tasksView.task(task, { detail: true }) });
  });

  addComment = asyncHandler(async (req, res) => {
    const task = await tasksService.addComment(req.validated.params.id, req.validated.body.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Comment added successfully',
      data: tasksView.task(task, { detail: true }),
    });
  });

  addProof = asyncHandler(async (req, res) => {
    const task = await tasksService.addProof(req.validated.params.id, req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Proof added successfully',
      data: tasksView.task(task, { detail: true }),
    });
  });

  deleteProof = asyncHandler(async (req, res) => {
    const task = await tasksService.deleteProof(req.validated.params.id, req.validated.params.proofId, req.user);
    return success(res, { message: 'Proof deleted successfully', data: tasksView.task(task, { detail: true }) });
  });

  listActivity = asyncHandler(async (req, res) => {
    const items = await tasksService.listActivity(req.validated.params.id, req.user);
    return success(res, {
      message: 'Task activity fetched successfully',
      data: items.map(tasksView.activity),
    });
  });
}

module.exports = new TasksController();

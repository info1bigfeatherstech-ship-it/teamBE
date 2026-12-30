const { Router } = require('express');
const tasksController = require('../controllers/tasks.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createProjectSchema,
  updateProjectSchema,
  listProjectsSchema,
  createTaskSchema,
  updateTaskSchema,
  listTasksSchema,
  progressSchema,
  assigneeSchema,
  assigneeIdSchema,
  checklistCreateSchema,
  checklistUpdateSchema,
  commentSchema,
  proofSchema,
  proofIdSchema,
  taskIdSchema,
  projectIdSchema,
  getStatusSchema,
} = require('../validators/tasks.validator');

const router = Router();
const companyRoles = authorize('ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE');

router.get('/status', tasksController.getStatus);

router.use(authenticate, requireCompany);

router.get('/projects', companyRoles, validate(listProjectsSchema), tasksController.listProjects);
router.post('/projects', companyRoles, validate(createProjectSchema), tasksController.createProject);
router.get('/projects/:id', companyRoles, validate(projectIdSchema), tasksController.getProject);
router.patch('/projects/:id', companyRoles, validate(updateProjectSchema), tasksController.updateProject);
router.delete('/projects/:id', companyRoles, validate(projectIdSchema), tasksController.deactivateProject);

router.get('/assignees', companyRoles, validate(getStatusSchema), tasksController.listAssignees);
router.get('/me', companyRoles, validate(listTasksSchema), tasksController.listOwn);
router.get('/team', companyRoles, validate(listTasksSchema), tasksController.listTeam);

router.post('/', companyRoles, validate(createTaskSchema), tasksController.createTask);
router.get('/', companyRoles, validate(listTasksSchema), tasksController.listTasks);
router.get('/:id', companyRoles, validate(taskIdSchema), tasksController.getTask);
router.patch('/:id', companyRoles, validate(updateTaskSchema), tasksController.updateTask);
router.post('/:id/cancel', companyRoles, validate(taskIdSchema), tasksController.cancelTask);
router.patch('/:id/progress', companyRoles, validate(progressSchema), tasksController.updateProgress);
router.post('/:id/assignees', companyRoles, validate(assigneeSchema), tasksController.addAssignee);
router.delete('/:id/assignees/:employeeId', companyRoles, validate(assigneeIdSchema), tasksController.removeAssignee);
router.post('/:id/checklist', companyRoles, validate(checklistCreateSchema), tasksController.addChecklistItem);
router.patch('/:id/checklist/:itemId', companyRoles, validate(checklistUpdateSchema), tasksController.updateChecklistItem);
router.post('/:id/comments', companyRoles, validate(commentSchema), tasksController.addComment);
router.post('/:id/proofs', companyRoles, validate(proofSchema), tasksController.addProof);
router.delete('/:id/proofs/:proofId', companyRoles, validate(proofIdSchema), tasksController.deleteProof);
router.get('/:id/activity', companyRoles, validate(taskIdSchema), tasksController.listActivity);

module.exports = router;

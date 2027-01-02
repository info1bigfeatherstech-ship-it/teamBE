const { Router } = require('express');
const employeesController = require('../controllers/employees.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { uploadImportFile } = require('../middleware/import-upload.middleware');
const {
  importTemplateSchema,
  importEmployeesSchema,
  createEmployeeSchema,
  updateEmployeeSchema,
  createLoginSchema,
  linkLoginSchema,
  employeeIdSchema,
  listEmployeesSchema,
} = require('../validators/employees.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', employeesController.getStatus);

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(listEmployeesSchema), employeesController.list);
router.get('/me', employeesController.getMe);
router.get('/import/template', canWrite, validate(importTemplateSchema), employeesController.importTemplate);
router.post('/import', canWrite, validate(importEmployeesSchema), uploadImportFile, employeesController.importEmployees);
router.get('/:id', canRead, validate(employeeIdSchema), employeesController.getById);
router.post('/', canWrite, validate(createEmployeeSchema), employeesController.create);
router.patch('/:id', canWrite, validate(updateEmployeeSchema), employeesController.update);
router.post('/:id/login', canWrite, validate(createLoginSchema), employeesController.createLogin);
router.post('/:id/login/link', authorize('ADMIN'), validate(linkLoginSchema), employeesController.linkLogin);
router.delete('/:id', canWrite, validate(employeeIdSchema), employeesController.deactivate);

module.exports = router;

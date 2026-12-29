const { Router } = require('express');
const departmentsController = require('../controllers/departments.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createDepartmentSchema,
  updateDepartmentSchema,
  departmentIdSchema,
  listDepartmentsSchema,
} = require('../validators/departments.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(listDepartmentsSchema), departmentsController.list);
router.get('/:id', canRead, validate(departmentIdSchema), departmentsController.getById);
router.post('/', canWrite, validate(createDepartmentSchema), departmentsController.create);
router.patch('/:id', canWrite, validate(updateDepartmentSchema), departmentsController.update);
router.delete('/:id', canWrite, validate(departmentIdSchema), departmentsController.deactivate);

module.exports = router;

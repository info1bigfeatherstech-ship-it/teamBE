const { Router } = require('express');
const shiftsController = require('../controllers/shifts.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createShiftSchema,
  updateShiftSchema,
  shiftIdSchema,
  listShiftsSchema,
  assignShiftSchema,
  listAssignmentsSchema,
  currentShiftSchema,
} = require('../validators/shifts.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', shiftsController.getStatus);

router.use(authenticate, requireCompany);

router.get('/assignments', canRead, validate(listAssignmentsSchema), shiftsController.listAssignments);
router.post('/assignments', canWrite, validate(assignShiftSchema), shiftsController.assign);
router.get(
  '/assignments/current/:employeeId',
  canRead,
  validate(currentShiftSchema),
  shiftsController.current
);

router.get('/', canRead, validate(listShiftsSchema), shiftsController.list);
router.get('/:id', canRead, validate(shiftIdSchema), shiftsController.getById);
router.post('/', canWrite, validate(createShiftSchema), shiftsController.create);
router.patch('/:id', canWrite, validate(updateShiftSchema), shiftsController.update);
router.delete('/:id', canWrite, validate(shiftIdSchema), shiftsController.deactivate);

module.exports = router;

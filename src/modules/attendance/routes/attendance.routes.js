const { Router } = require('express');
const attendanceController = require('../controllers/attendance.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  calculateSchema,
  listSchema,
  myListSchema,
  summarySchema,
  mySummarySchema,
  attendanceIdSchema,
} = require('../validators/attendance.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', attendanceController.getStatus);

router.use(authenticate, requireCompany);

router.get('/me', validate(myListSchema), attendanceController.listOwn);
router.get('/me/summary', validate(mySummarySchema), attendanceController.summaryOwn);
router.get('/me/:id', validate(attendanceIdSchema), attendanceController.getOwnById);

router.post('/calculate', canWrite, validate(calculateSchema), attendanceController.calculate);
router.get('/summary', canRead, validate(summarySchema), attendanceController.summary);
router.get('/', canRead, validate(listSchema), attendanceController.list);
router.get('/:id', canRead, validate(attendanceIdSchema), attendanceController.getById);

module.exports = router;

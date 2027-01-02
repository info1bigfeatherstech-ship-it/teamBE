const { Router } = require('express');
const holidaysController = require('../controllers/holidays.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { createSchema, updateSchema, holidayIdSchema, listSchema } = require('../validators/holidays.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', holidaysController.getStatus);

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(listSchema), holidaysController.list);
router.post('/', canWrite, validate(createSchema), holidaysController.create);
router.get('/:id', canRead, validate(holidayIdSchema), holidaysController.getById);
router.patch('/:id', canWrite, validate(updateSchema), holidaysController.update);
router.delete('/:id', canWrite, validate(holidayIdSchema), holidaysController.remove);

module.exports = router;

const { Router } = require('express');
const monthsController = require('../controllers/months.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { listSchema, monthParamSchema, closeSchema, reopenSchema } = require('../validators/months.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR');
const canClose = authorize('ADMIN', 'HR');
const canReopen = authorize('ADMIN');

router.get('/status', monthsController.getStatus);

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(listSchema), monthsController.list);
router.get('/:month', canRead, validate(monthParamSchema), monthsController.getByMonth);
router.post('/:month/close', canClose, validate(closeSchema), monthsController.close);
router.post('/:month/reopen', canReopen, validate(reopenSchema), monthsController.reopen);

module.exports = router;

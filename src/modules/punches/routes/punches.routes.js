const { Router } = require('express');
const punchesController = require('../controllers/punches.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { createPunchSchema, punchIdSchema, listPunchesSchema, myPunchesSchema, myTodaySchema, selfPunchSchema } = require('../validators/punches.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', punchesController.getStatus);

router.use(authenticate, requireCompany);

router.post('/me', validate(selfPunchSchema), punchesController.createOwn);
router.get('/me', validate(myPunchesSchema), punchesController.listOwn);
router.get('/me/today', validate(myTodaySchema), punchesController.today);

router.get('/', canRead, validate(listPunchesSchema), punchesController.list);
router.get('/:id', canRead, validate(punchIdSchema), punchesController.getById);
router.post('/', canWrite, validate(createPunchSchema), punchesController.create);

module.exports = router;

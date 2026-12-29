const { Router } = require('express');
const correctionsController = require('../controllers/corrections.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  addSchema,
  punchActionSchema,
  listSchema,
  myListSchema,
  correctionIdSchema,
} = require('../validators/corrections.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', correctionsController.getStatus);

router.use(authenticate, requireCompany);

router.get('/me', validate(myListSchema), correctionsController.listOwn);
router.get('/me/:id', validate(correctionIdSchema), correctionsController.getOwnById);

router.post('/add', canWrite, validate(addSchema), correctionsController.add);
router.post('/ignore', canWrite, validate(punchActionSchema), correctionsController.ignore);
router.post('/restore', canWrite, validate(punchActionSchema), correctionsController.restore);
router.get('/', canRead, validate(listSchema), correctionsController.list);
router.get('/:id', canRead, validate(correctionIdSchema), correctionsController.getById);

module.exports = router;

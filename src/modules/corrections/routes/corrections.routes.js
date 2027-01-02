const { Router } = require('express');
const correctionsController = require('../controllers/corrections.controller');
const requestsController = require('../controllers/correction-requests.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  addSchema,
  punchActionSchema,
  listSchema,
  myListSchema,
  correctionIdSchema,
  createRequestSchema,
  listRequestsSchema,
  myRequestsSchema,
  requestIdSchema,
  approveRequestSchema,
  rejectRequestSchema,
} = require('../validators/corrections.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');
const canDecide = authorize('ADMIN', 'HR', 'MANAGER');

router.get('/status', correctionsController.getStatus);

router.use(authenticate, requireCompany);

router.post('/requests/me', validate(createRequestSchema), requestsController.createOwn);
router.get('/requests/me', validate(myRequestsSchema), requestsController.listOwn);
router.get('/requests/me/:id', validate(requestIdSchema), requestsController.getOwnById);
router.post('/requests/me/:id/cancel', validate(requestIdSchema), requestsController.cancelOwn);
router.get('/requests', canRead, validate(listRequestsSchema), requestsController.list);
router.post('/requests/:id/approve', canDecide, validate(approveRequestSchema), requestsController.approve);
router.post('/requests/:id/reject', canDecide, validate(rejectRequestSchema), requestsController.reject);
router.get('/requests/:id', canRead, validate(requestIdSchema), requestsController.getById);

router.get('/me', validate(myListSchema), correctionsController.listOwn);
router.get('/me/:id', validate(correctionIdSchema), correctionsController.getOwnById);

router.post('/add', canWrite, validate(addSchema), correctionsController.add);
router.post('/ignore', canWrite, validate(punchActionSchema), correctionsController.ignore);
router.post('/restore', canWrite, validate(punchActionSchema), correctionsController.restore);
router.get('/', canRead, validate(listSchema), correctionsController.list);
router.get('/:id', canRead, validate(correctionIdSchema), correctionsController.getById);

module.exports = router;

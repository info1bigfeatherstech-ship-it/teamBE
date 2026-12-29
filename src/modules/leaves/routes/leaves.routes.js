const { Router } = require('express');
const leavesController = require('../controllers/leaves.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createTypeSchema,
  updateTypeSchema,
  typeIdSchema,
  listTypesSchema,
  balanceQuerySchema,
  ownBalanceQuerySchema,
  setBalanceSchema,
  createOwnSchema,
  createRequestSchema,
  listSchema,
  myListSchema,
  requestIdSchema,
  approveSchema,
  rejectSchema,
} = require('../validators/leaves.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');
const canDecide = authorize('ADMIN', 'HR', 'MANAGER');

router.get('/status', leavesController.getStatus);

router.use(authenticate, requireCompany);

router.get('/types', validate(listTypesSchema), leavesController.listTypes);
router.post('/types', canWrite, validate(createTypeSchema), leavesController.createType);
router.get('/types/:id', validate(typeIdSchema), leavesController.getType);
router.patch('/types/:id', canWrite, validate(updateTypeSchema), leavesController.updateType);
router.delete('/types/:id', canWrite, validate(typeIdSchema), leavesController.deactivateType);

router.get('/balances', canRead, validate(balanceQuerySchema), leavesController.getBalances);
router.put('/balances', canWrite, validate(setBalanceSchema), leavesController.setBalance);

router.get('/me/balances', validate(ownBalanceQuerySchema), leavesController.ownBalances);
router.get('/me', validate(myListSchema), leavesController.listOwn);
router.post('/me', validate(createOwnSchema), leavesController.createOwn);
router.get('/me/:id', validate(requestIdSchema), leavesController.getOwnById);
router.post('/me/:id/cancel', validate(requestIdSchema), leavesController.cancelOwn);

router.post('/', canWrite, validate(createRequestSchema), leavesController.createRequest);
router.get('/', canRead, validate(listSchema), leavesController.list);
router.post('/:id/approve', canDecide, validate(approveSchema), leavesController.approve);
router.post('/:id/reject', canDecide, validate(rejectSchema), leavesController.reject);
router.post('/:id/cancel', canWrite, validate(requestIdSchema), leavesController.cancel);
router.get('/:id', canRead, validate(requestIdSchema), leavesController.getById);

module.exports = router;

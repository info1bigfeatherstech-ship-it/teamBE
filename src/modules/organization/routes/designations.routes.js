const { Router } = require('express');
const designationsController = require('../controllers/designations.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createDesignationSchema,
  updateDesignationSchema,
  designationIdSchema,
  listDesignationsSchema,
} = require('../validators/designations.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER');
const canWrite = authorize('ADMIN', 'HR');

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(listDesignationsSchema), designationsController.list);
router.get('/:id', canRead, validate(designationIdSchema), designationsController.getById);
router.post('/', canWrite, validate(createDesignationSchema), designationsController.create);
router.patch('/:id', canWrite, validate(updateDesignationSchema), designationsController.update);
router.delete('/:id', canWrite, validate(designationIdSchema), designationsController.deactivate);

module.exports = router;

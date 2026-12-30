const { Router } = require('express');
const settingsController = require('../controllers/settings.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { getSettingsSchema, updateSettingsSchema } = require('../validators/settings.validator');

const router = Router();
const canRead = authorize('ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE');
const canWrite = authorize('ADMIN', 'HR');

router.get('/status', settingsController.getStatus);

router.use(authenticate, requireCompany);

router.get('/', canRead, validate(getSettingsSchema), settingsController.getCurrent);
router.patch('/', canWrite, validate(updateSettingsSchema), settingsController.updateCurrent);

module.exports = router;

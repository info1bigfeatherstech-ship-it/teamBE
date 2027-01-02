const { Router } = require('express');
const dashboardController = require('../controllers/dashboard.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { getDashboardSchema } = require('../validators/dashboard.validator');

const router = Router();

router.get('/status', dashboardController.getStatus);
router.get('/', authenticate, requireCompany, validate(getDashboardSchema), dashboardController.getDashboard);

module.exports = router;

const { Router } = require('express');
const organizationController = require('../controllers/organization.controller');
const departmentsRoutes = require('./departments.routes');
const designationsRoutes = require('./designations.routes');

const router = Router();

router.get('/status', organizationController.getStatus);
router.use('/departments', departmentsRoutes);
router.use('/designations', designationsRoutes);

module.exports = router;

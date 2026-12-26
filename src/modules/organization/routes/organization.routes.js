const { Router } = require('express');
const organizationController = require('../controllers/organization.controller');

const router = Router();

router.get('/status', organizationController.getStatus);

module.exports = router;

const { Router } = require('express');
const dashboardController = require('../controllers/dashboard.controller');

const router = Router();

router.get('/status', dashboardController.getStatus);

module.exports = router;

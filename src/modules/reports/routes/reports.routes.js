const { Router } = require('express');
const reportsController = require('../controllers/reports.controller');

const router = Router();

router.get('/status', reportsController.getStatus);

module.exports = router;

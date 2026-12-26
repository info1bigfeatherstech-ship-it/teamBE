const { Router } = require('express');
const payrollController = require('../controllers/payroll.controller');

const router = Router();

router.get('/status', payrollController.getStatus);

module.exports = router;

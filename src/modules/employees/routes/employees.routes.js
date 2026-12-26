const { Router } = require('express');
const employeesController = require('../controllers/employees.controller');

const router = Router();

router.get('/status', employeesController.getStatus);

module.exports = router;

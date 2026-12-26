const { Router } = require('express');
const shiftsController = require('../controllers/shifts.controller');

const router = Router();

router.get('/status', shiftsController.getStatus);

module.exports = router;

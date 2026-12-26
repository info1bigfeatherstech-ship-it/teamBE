const { Router } = require('express');
const attendanceController = require('../controllers/attendance.controller');

const router = Router();

router.get('/status', attendanceController.getStatus);

module.exports = router;

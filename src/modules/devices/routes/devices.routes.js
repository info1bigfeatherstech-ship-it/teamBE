const { Router } = require('express');
const devicesController = require('../controllers/devices.controller');

const router = Router();

router.get('/status', devicesController.getStatus);

module.exports = router;

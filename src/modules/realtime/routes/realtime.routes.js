const { Router } = require('express');
const realtimeController = require('../controllers/realtime.controller');

const router = Router();

router.get('/status', realtimeController.getStatus);

module.exports = router;

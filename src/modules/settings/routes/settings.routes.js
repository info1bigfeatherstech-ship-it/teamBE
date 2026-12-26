const { Router } = require('express');
const settingsController = require('../controllers/settings.controller');

const router = Router();

router.get('/status', settingsController.getStatus);

module.exports = router;

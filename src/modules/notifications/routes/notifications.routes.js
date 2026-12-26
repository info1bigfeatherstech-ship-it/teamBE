const { Router } = require('express');
const notificationsController = require('../controllers/notifications.controller');

const router = Router();

router.get('/status', notificationsController.getStatus);

module.exports = router;

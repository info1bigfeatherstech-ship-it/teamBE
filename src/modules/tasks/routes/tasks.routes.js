const { Router } = require('express');
const tasksController = require('../controllers/tasks.controller');

const router = Router();

router.get('/status', tasksController.getStatus);

module.exports = router;

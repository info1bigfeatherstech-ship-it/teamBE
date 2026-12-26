const { Router } = require('express');
const leavesController = require('../controllers/leaves.controller');

const router = Router();

router.get('/status', leavesController.getStatus);

module.exports = router;

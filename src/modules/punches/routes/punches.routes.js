const { Router } = require('express');
const punchesController = require('../controllers/punches.controller');

const router = Router();

router.get('/status', punchesController.getStatus);

module.exports = router;

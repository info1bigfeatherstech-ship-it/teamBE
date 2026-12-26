const { Router } = require('express');
const correctionsController = require('../controllers/corrections.controller');

const router = Router();

router.get('/status', correctionsController.getStatus);

module.exports = router;

const { Router } = require('express');
const documentsController = require('../controllers/documents.controller');

const router = Router();

router.get('/status', documentsController.getStatus);

module.exports = router;

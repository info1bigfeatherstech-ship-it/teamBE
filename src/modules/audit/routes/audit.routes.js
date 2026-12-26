const { Router } = require('express');
const auditController = require('../controllers/audit.controller');

const router = Router();

router.get('/status', auditController.getStatus);

module.exports = router;

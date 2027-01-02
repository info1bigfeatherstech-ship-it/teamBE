const { Router } = require('express');
const notificationsController = require('../controllers/notifications.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const { listSchema, idSchema } = require('../validators/notifications.validator');

const router = Router();

router.get('/status', notificationsController.getStatus);

router.use(authenticate, requireCompany);

router.get('/', validate(listSchema), notificationsController.list);
router.get('/unread-count', notificationsController.unreadCount);
router.post('/read-all', notificationsController.markAllRead);
router.post('/:id/read', validate(idSchema), notificationsController.markRead);

module.exports = router;

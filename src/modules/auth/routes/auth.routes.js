const { Router } = require('express');
const authController = require('../controllers/auth.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate } = require('../../../common/middleware/auth.middleware');
const { loginSchema, changePasswordSchema } = require('../validators/auth.validator');

const router = Router();

router.post('/login', validate(loginSchema), authController.login);
// The refresh token is accepted only from the httpOnly cookie, never from the body.
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);
router.get('/me', authenticate, authController.me);
router.post('/change-password', authenticate, validate(changePasswordSchema), authController.changePassword);

module.exports = router;

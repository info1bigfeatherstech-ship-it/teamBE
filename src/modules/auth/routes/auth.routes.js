const { Router } = require('express');
const authController = require('../controllers/auth.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticatePendingPasswordChange } = require('../../../common/middleware/auth.middleware');
const { loginSchema, changePasswordSchema } = require('../validators/auth.validator');

const router = Router();

// Responses here carry tokens, so no browser or proxy may cache them.
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/login', validate(loginSchema), authController.login);
// The refresh token is accepted only from the httpOnly cookie, never from the body.
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);
router.get('/me', authenticatePendingPasswordChange, authController.me);
router.post(
  '/change-password',
  authenticatePendingPasswordChange,
  validate(changePasswordSchema),
  authController.changePassword
);

module.exports = router;

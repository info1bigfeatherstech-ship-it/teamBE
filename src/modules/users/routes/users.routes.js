const { Router } = require('express');
const usersController = require('../controllers/users.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createUserSchema,
  updateUserSchema,
  resetPasswordSchema,
  userIdSchema,
  listUsersSchema,
} = require('../validators/users.validator');

const router = Router();

router.use(authenticate, requireCompany, authorize('ADMIN'));

router.post('/', validate(createUserSchema), usersController.create);
router.get('/', validate(listUsersSchema), usersController.list);
router.get('/:id', validate(userIdSchema), usersController.getById);
router.patch('/:id', validate(updateUserSchema), usersController.update);
router.post('/:id/reset-password', validate(resetPasswordSchema), usersController.resetPassword);
router.delete('/:id', validate(userIdSchema), usersController.deactivate);

module.exports = router;

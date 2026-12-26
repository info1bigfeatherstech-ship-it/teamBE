const { Router } = require('express');
const usersController = require('../controllers/users.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const {
  createUserSchema,
  updateUserSchema,
  userIdSchema,
  listUsersSchema,
} = require('../validators/users.validator');

const router = Router();

router.use(authenticate, authorize('ADMIN'));

router.post('/', validate(createUserSchema), usersController.create);
router.get('/', validate(listUsersSchema), usersController.list);
router.get('/:id', validate(userIdSchema), usersController.getById);
router.patch('/:id', validate(updateUserSchema), usersController.update);
router.delete('/:id', validate(userIdSchema), usersController.deactivate);

module.exports = router;

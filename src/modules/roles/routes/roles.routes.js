const { Router } = require('express');
const rolesController = require('../controllers/roles.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createRoleSchema,
  updateRoleSchema,
  roleIdSchema,
  listRolesSchema,
} = require('../validators/roles.validator');

const router = Router();

router.use(authenticate, requireCompany);

router.get('/', authorize('ADMIN', 'HR'), validate(listRolesSchema), rolesController.list);
router.get('/:id', authorize('ADMIN', 'HR'), validate(roleIdSchema), rolesController.getById);
router.post('/', authorize('ADMIN'), validate(createRoleSchema), rolesController.create);
router.patch('/:id', authorize('ADMIN'), validate(updateRoleSchema), rolesController.update);
router.delete('/:id', authorize('ADMIN'), validate(roleIdSchema), rolesController.deactivate);

module.exports = router;

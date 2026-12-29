const { Router } = require('express');
const companiesController = require('../controllers/companies.controller');
const validate = require('../../../common/middleware/validate.middleware');
const { authenticate, authorize } = require('../../../common/middleware/auth.middleware');
const { requireCompany } = require('../../../common/middleware/company.middleware');
const {
  createCompanySchema,
  updateCompanySchema,
  companyIdSchema,
  listCompaniesSchema,
  myCompanySchema,
} = require('../validators/companies.validator');

const router = Router();

router.use(authenticate);

router.get('/me', requireCompany, validate(myCompanySchema), companiesController.getMine);

router.use(authorize('PLATFORM_ADMIN'));

router.get('/', validate(listCompaniesSchema), companiesController.list);
router.post('/', validate(createCompanySchema), companiesController.create);
router.get('/:id', validate(companyIdSchema), companiesController.getById);
router.patch('/:id', validate(updateCompanySchema), companiesController.update);

module.exports = router;

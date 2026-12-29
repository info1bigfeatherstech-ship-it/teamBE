const companiesService = require('../services/companies.service');
const companiesView = require('../views/companies.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class CompaniesController {
  create = asyncHandler(async (req, res) => {
    const result = await companiesService.createCompany(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Company created successfully',
      data: companiesView.created(result),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await companiesService.listCompanies(req.validated.query);
    return success(res, {
      message: 'Companies fetched successfully',
      data: companiesView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const company = await companiesService.getCompanyById(req.validated.params.id);
    return success(res, {
      message: 'Company fetched successfully',
      data: companiesView.one(company),
    });
  });

  getMine = asyncHandler(async (req, res) => {
    const company = await companiesService.getMyCompany(req.user);
    return success(res, {
      message: 'Company fetched successfully',
      data: companiesView.one(company),
    });
  });

  update = asyncHandler(async (req, res) => {
    const company = await companiesService.updateCompany(req.validated.params.id, req.validated.body);
    return success(res, {
      message: 'Company updated successfully',
      data: companiesView.one(company),
    });
  });
}

module.exports = new CompaniesController();

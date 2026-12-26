const organizationService = require('../services/organization.service');
const organizationView = require('../views/organization.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class OrganizationController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await organizationService.getStatus();
    return success(res, {
      message: 'Organization module is ready',
      data: organizationView.status(status),
    });
  });
}

module.exports = new OrganizationController();

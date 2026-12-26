const organizationModel = require('../models/organization.model');
const organizationConstants = require('../constants/organization.constants');

class OrganizationService {
  async getStatus() {
    return organizationModel.getStatus(organizationConstants.MODULE_NAME);
  }
}

module.exports = new OrganizationService();

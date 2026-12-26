const auditModel = require('../models/audit.model');
const auditConstants = require('../constants/audit.constants');

class AuditService {
  async getStatus() {
    return auditModel.getStatus(auditConstants.MODULE_NAME);
  }
}

module.exports = new AuditService();

const auditService = require('../services/audit.service');
const auditView = require('../views/audit.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class AuditController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await auditService.getStatus();
    return success(res, {
      message: 'Audit module is ready',
      data: auditView.status(status),
    });
  });
}

module.exports = new AuditController();

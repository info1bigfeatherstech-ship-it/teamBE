const payrollService = require('../services/payroll.service');
const payrollView = require('../views/payroll.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class PayrollController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await payrollService.getStatus();
    return success(res, {
      message: 'Payroll module is ready',
      data: payrollView.status(status),
    });
  });
}

module.exports = new PayrollController();

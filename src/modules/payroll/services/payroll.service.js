const payrollModel = require('../models/payroll.model');
const payrollConstants = require('../constants/payroll.constants');

class PayrollService {
  async getStatus() {
    return payrollModel.getStatus(payrollConstants.MODULE_NAME);
  }
}

module.exports = new PayrollService();

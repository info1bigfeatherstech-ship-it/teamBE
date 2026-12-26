const employeesService = require('../services/employees.service');
const employeesView = require('../views/employees.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class EmployeesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await employeesService.getStatus();
    return success(res, {
      message: 'Employees module is ready',
      data: employeesView.status(status),
    });
  });
}

module.exports = new EmployeesController();

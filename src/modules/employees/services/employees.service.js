const employeesModel = require('../models/employees.model');
const employeesConstants = require('../constants/employees.constants');

class EmployeesService {
  async getStatus() {
    return employeesModel.getStatus(employeesConstants.MODULE_NAME);
  }
}

module.exports = new EmployeesService();

const employeesService = require('../services/employees.service');
const employeesView = require('../views/employees.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class EmployeesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await employeesService.getStatus();
    return success(res, {
      message: 'Employees module is ready',
      data: employeesView.status(status),
    });
  });

  create = asyncHandler(async (req, res) => {
    const employee = await employeesService.createEmployee(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Employee created successfully',
      data: employeesView.one(employee),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await employeesService.listEmployees(req.validated.query, req.user);
    return success(res, {
      message: 'Employees fetched successfully',
      data: employeesView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const employee = await employeesService.getVisibleEmployee(req.validated.params.id, req.user);
    return success(res, {
      message: 'Employee fetched successfully',
      data: employeesView.one(employee),
    });
  });

  update = asyncHandler(async (req, res) => {
    const employee = await employeesService.updateEmployee(
      req.validated.params.id,
      req.validated.body,
      req.user
    );
    return success(res, {
      message: 'Employee updated successfully',
      data: employeesView.one(employee),
    });
  });

  createLogin = asyncHandler(async (req, res) => {
    const employee = await employeesService.createLogin(
      req.validated.params.id,
      req.validated.body,
      req.user
    );
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Employee login created successfully',
      data: employeesView.one(employee),
    });
  });

  linkLogin = asyncHandler(async (req, res) => {
    const employee = await employeesService.linkLogin(
      req.validated.params.id,
      req.validated.body,
      req.user
    );
    return success(res, {
      message: 'User linked to employee successfully',
      data: employeesView.one(employee),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const employee = await employeesService.deactivateEmployee(req.validated.params.id, req.user);
    return success(res, {
      message: 'Employee deactivated successfully',
      data: employeesView.one(employee),
    });
  });
}

module.exports = new EmployeesController();

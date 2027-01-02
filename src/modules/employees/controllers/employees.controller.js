const employeesService = require('../services/employees.service');
const employeeImportService = require('../services/employee-import.service');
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

  getMe = asyncHandler(async (req, res) => {
    const employee = await employeesService.getOwnEmployee(req.user);
    return success(res, {
      message: 'Employee fetched successfully',
      data: employeesView.one(employee),
    });
  });

  importTemplate = asyncHandler(async (req, res) => {
    const file = await employeeImportService.getTemplate(req.validated.query.format);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(HTTP_STATUS.OK).send(file.content);
  });

  importEmployees = asyncHandler(async (req, res) => {
    const result = await employeeImportService.importEmployees(req.file, req.validated.query, req.user);
    let message = 'Employees imported successfully';
    if (result.dryRun) {
      message = result.valid ? 'Import file is valid' : 'Import file has errors';
    }
    return success(res, {
      statusCode: result.dryRun ? HTTP_STATUS.OK : HTTP_STATUS.CREATED,
      message,
      data: employeesView.importResult(result),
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

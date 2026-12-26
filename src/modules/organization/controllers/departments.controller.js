const departmentsService = require('../services/departments.service');
const departmentsView = require('../views/departments.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class DepartmentsController {
  create = asyncHandler(async (req, res) => {
    const department = await departmentsService.createDepartment(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Department created successfully',
      data: departmentsView.one(department),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await departmentsService.listDepartments(req.validated.query);
    return success(res, {
      message: 'Departments fetched successfully',
      data: departmentsView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const department = await departmentsService.getDepartmentById(req.validated.params.id);
    return success(res, {
      message: 'Department fetched successfully',
      data: departmentsView.one(department),
    });
  });

  update = asyncHandler(async (req, res) => {
    const department = await departmentsService.updateDepartment(
      req.validated.params.id,
      req.validated.body
    );
    return success(res, {
      message: 'Department updated successfully',
      data: departmentsView.one(department),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const department = await departmentsService.deactivateDepartment(req.validated.params.id);
    return success(res, {
      message: 'Department deactivated successfully',
      data: departmentsView.one(department),
    });
  });
}

module.exports = new DepartmentsController();

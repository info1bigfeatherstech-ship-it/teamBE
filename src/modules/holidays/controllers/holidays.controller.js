const holidaysService = require('../services/holidays.service');
const holidaysView = require('../views/holidays.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class HolidaysController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await holidaysService.getStatus();
    return success(res, { message: 'Holidays module is ready', data: holidaysView.status(status) });
  });

  list = asyncHandler(async (req, res) => {
    const result = await holidaysService.list(req.validated.query);
    return success(res, { message: 'Holidays fetched successfully', data: holidaysView.many(result.items), meta: result.meta });
  });

  getById = asyncHandler(async (req, res) => {
    const holiday = await holidaysService.getById(req.validated.params.id);
    return success(res, { message: 'Holiday fetched successfully', data: holidaysView.one(holiday) });
  });

  create = asyncHandler(async (req, res) => {
    const result = await holidaysService.create(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Holiday created successfully',
      data: holidaysView.changed(result),
    });
  });

  update = asyncHandler(async (req, res) => {
    const result = await holidaysService.update(req.validated.params.id, req.validated.body, req.user);
    return success(res, { message: 'Holiday updated successfully', data: holidaysView.changed(result) });
  });

  remove = asyncHandler(async (req, res) => {
    const result = await holidaysService.remove(req.validated.params.id, req.user);
    return success(res, { message: 'Holiday deleted successfully', data: holidaysView.changed(result) });
  });
}

module.exports = new HolidaysController();

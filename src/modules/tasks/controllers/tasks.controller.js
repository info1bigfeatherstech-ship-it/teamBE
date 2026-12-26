const tasksService = require('../services/tasks.service');
const tasksView = require('../views/tasks.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class TasksController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await tasksService.getStatus();
    return success(res, {
      message: 'Tasks module is ready',
      data: tasksView.status(status),
    });
  });
}

module.exports = new TasksController();

const tasksModel = require('../models/tasks.model');
const tasksConstants = require('../constants/tasks.constants');

class TasksService {
  async getStatus() {
    return tasksModel.getStatus(tasksConstants.MODULE_NAME);
  }
}

module.exports = new TasksService();

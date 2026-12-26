const documentsModel = require('../models/documents.model');
const documentsConstants = require('../constants/documents.constants');

class DocumentsService {
  async getStatus() {
    return documentsModel.getStatus(documentsConstants.MODULE_NAME);
  }
}

module.exports = new DocumentsService();

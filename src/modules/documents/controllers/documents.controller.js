const documentsService = require('../services/documents.service');
const documentsView = require('../views/documents.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class DocumentsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await documentsService.getStatus();
    return success(res, {
      message: 'Documents module is ready',
      data: documentsView.status(status),
    });
  });
}

module.exports = new DocumentsController();

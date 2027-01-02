const express = require('express');
const cors = require('cors');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const hpp = require('hpp');
const env = require('./config/env');
const corsOptions = require('./config/cors');
const helmetMiddleware = require('./config/helmet');
const morganMiddleware = require('./config/morgan');
const {
  createGlobalRateLimiter,
  createAuthRateLimiter,
  createForgotPasswordRateLimiter,
  createResetPasswordRateLimiter,
} = require('./config/rate-limit');
const requestIdMiddleware = require('./common/middleware/request-id.middleware');
const notFoundMiddleware = require('./common/middleware/not-found.middleware');
const errorMiddleware = require('./common/middleware/error.middleware');
const { moduleRouters } = require('./routes');
const { success, failure } = require('./common/utils/api-response');
const { getReadiness } = require('./common/health');
const { HTTP_STATUS } = require('./common/constants/http.constants');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy ? 1 : false);

  app.use(requestIdMiddleware);
  app.use(helmetMiddleware);
  app.use(cors(corsOptions));
  app.use(compression());
  app.use(morganMiddleware);
  app.use(express.json({ limit: env.bodyLimit }));
  app.use(express.urlencoded({ extended: true, limit: env.bodyLimit }));
  app.use(cookieParser(env.cookieSecret));
  app.use(
    hpp({
      whitelist: ['page', 'pageSize', 'sort', 'status', 'departmentId'],
    })
  );
  app.use(createGlobalRateLimiter());

  app.get('/health', (req, res) => {
    return success(res, {
      message: 'Team Centro backend is healthy',
      data: {
        app: env.appName,
        environment: env.nodeEnv,
        uptimeSeconds: Math.round(process.uptime()),
      },
    });
  });

  app.get('/ready', async (req, res) => {
    const readiness = await getReadiness();

    if (!readiness.ready) {
      return failure(res, {
        statusCode: HTTP_STATUS.SERVICE_UNAVAILABLE,
        message: 'Service is not ready',
        details: readiness,
      });
    }

    return success(res, {
      message: 'Team Centro backend is ready',
      data: readiness,
    });
  });

  const apiRouter = express.Router();

  moduleRouters.forEach(({ path, router }) => {
    apiRouter.use(path, router);
  });

  // Only endpoints that check a password; expired tokens on the others must not block logins.
  app.use(
    [`${env.apiPrefix}/auth/login`, `${env.apiPrefix}/auth/change-password`],
    createAuthRateLimiter()
  );
  app.use(`${env.apiPrefix}/auth/forgot-password`, createForgotPasswordRateLimiter());
  app.use(`${env.apiPrefix}/auth/reset-password`, createResetPasswordRateLimiter());
  app.use(env.apiPrefix, apiRouter);
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

module.exports = createApp;

const authService = require('../services/auth.service');
const authView = require('../views/auth.view');
const authConstants = require('../constants/auth.constants');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class AuthController {
  getRequestMeta(req) {
    return {
      ip: req.ip,
      userAgent: req.headers['user-agent'] || null,
    };
  }

  attachRefreshCookie(res, refreshToken) {
    res.cookie(authConstants.REFRESH_COOKIE_NAME, refreshToken, authService.getCookieOptions());
  }

  clearRefreshCookie(res) {
    res.clearCookie(authConstants.REFRESH_COOKIE_NAME, {
      ...authService.getCookieOptions(),
      expires: new Date(0),
    });
  }

  getRefreshToken(req) {
    return req.cookies?.[authConstants.REFRESH_COOKIE_NAME] || null;
  }

  login = asyncHandler(async (req, res) => {
    const session = await authService.login(req.validated.body, this.getRequestMeta(req));
    this.attachRefreshCookie(res, session.refreshToken);

    return success(res, {
      message: 'Login successful',
      data: authView.session(session),
    });
  });

  refresh = asyncHandler(async (req, res) => {
    const session = await authService.refresh(this.getRefreshToken(req), this.getRequestMeta(req));
    this.attachRefreshCookie(res, session.refreshToken);

    return success(res, {
      message: 'Token refreshed successfully',
      data: authView.session(session),
    });
  });

  logout = asyncHandler(async (req, res) => {
    await authService.logout(this.getRefreshToken(req));
    this.clearRefreshCookie(res);

    return success(res, {
      message: 'Logout successful',
      data: null,
    });
  });

  me = asyncHandler(async (req, res) => {
    const user = await authService.getMe(req.user.id);
    return success(res, {
      message: 'Authenticated user fetched successfully',
      data: authView.me(user),
    });
  });

  changePassword = asyncHandler(async (req, res) => {
    await authService.changePassword(req.user.id, req.validated.body);
    this.clearRefreshCookie(res);

    return success(res, {
      message: 'Password changed successfully. Please login again.',
      data: null,
    });
  });
}

module.exports = new AuthController();

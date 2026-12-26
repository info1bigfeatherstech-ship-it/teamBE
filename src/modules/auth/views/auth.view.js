const usersView = require('../../users/views/users.view');

function session(payload) {
  return {
    accessToken: payload.accessToken,
    tokenType: 'Bearer',
    expiresIn: payload.expiresIn,
    user: usersView.one(payload.user),
  };
}

function me(user) {
  return usersView.one(user);
}

module.exports = {
  session,
  me,
};

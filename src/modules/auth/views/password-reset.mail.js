const env = require('../../../config/env');
const { escapeHtml } = require('../../../common/mail/mailer');

function accountLabel(user) {
  return user.company ? `${env.appName} account at ${user.company.name} (${user.company.code})` : `${env.appName} account`;
}

function lifetimeLabel(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes >= 120 && minutes % 60 === 0) {
    return `${minutes / 60} hours`;
  }
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

function layout(paragraphs) {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#222;line-height:1.5">${paragraphs.join('')}</body></html>`;
}

function resetLinkMail(user, link, expiresInMs) {
  const greeting = `Hello ${user.firstName},`;
  const intro = `We received a request to reset the password for your ${accountLabel(user)}.`;
  const validity = `This link works once and expires in ${lifetimeLabel(expiresInMs)}.`;
  const ignore = 'If you did not ask for this, you can ignore this email. Your password stays the same.';

  return {
    to: user.email,
    subject: `Reset your ${env.appName} password`,
    text: [greeting, intro, link, validity, ignore].join('\n\n'),
    html: layout([
      `<p>${escapeHtml(greeting)}</p>`,
      `<p>${escapeHtml(intro)}</p>`,
      `<p><a href="${escapeHtml(link)}">Reset password</a></p>`,
      `<p>${escapeHtml(link)}</p>`,
      `<p>${escapeHtml(validity)}</p>`,
      `<p>${escapeHtml(ignore)}</p>`,
    ]),
  };
}

function passwordChangedMail(user, changedAt) {
  const lines = [
    `Hello ${user.firstName},`,
    `The password for your ${accountLabel(user)} was changed on ${changedAt.toUTCString()}. All devices were signed out.`,
    'If you did not make this change, reset your password again and contact your administrator immediately.',
  ];

  return {
    to: user.email,
    subject: `Your ${env.appName} password was changed`,
    text: lines.join('\n\n'),
    html: layout(lines.map((line) => `<p>${escapeHtml(line)}</p>`)),
  };
}

module.exports = { resetLinkMail, passwordChangedMail };

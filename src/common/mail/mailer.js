const nodemailer = require('nodemailer');
const env = require('../../config/env');

const CONNECTION_TIMEOUT_MS = 10 * 1000;
const SOCKET_TIMEOUT_MS = 20 * 1000;
const SEND_TIMEOUT_MS = 30 * 1000;

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

let transport = null;
let testHandler = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

function singleLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** Names of the settings still needed before mail can be sent. */
function missingMailConfig() {
  if (testHandler) {
    return [];
  }
  const { host, from, user, pass } = env.mail;
  const missing = [];
  if (!host) missing.push('SMTP_HOST');
  if (!from) missing.push('MAIL_FROM');
  if (user && !pass) missing.push('SMTP_PASS');
  if (pass && !user) missing.push('SMTP_USER');
  return missing;
}

function isMailConfigured() {
  return missingMailConfig().length === 0;
}

function getTransport() {
  if (!transport) {
    const { host, port, secure, user, pass } = env.mail;
    transport = nodemailer.createTransport({
      host,
      port,
      secure,
      // Credentials must never cross the network unencrypted in production.
      requireTLS: !secure && env.isProduction && Boolean(user),
      auth: user ? { user, pass } : undefined,
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      greetingTimeout: CONNECTION_TIMEOUT_MS,
      dnsTimeout: CONNECTION_TIMEOUT_MS,
      socketTimeout: SOCKET_TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text, html }) {
  const message = { from: env.mail.from, to, subject: singleLine(subject), text, html };

  if (testHandler) {
    await testHandler(message);
    return;
  }

  const missing = missingMailConfig();
  if (missing.length > 0) {
    throw new Error(`Mail is not configured: ${missing.join(', ')}`);
  }

  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Sending mail timed out')), SEND_TIMEOUT_MS);
    timer.unref();
  });

  try {
    // An address object stops nodemailer from parsing a list of recipients.
    await Promise.race([getTransport().sendMail({ ...message, to: { name: '', address: to } }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Test hook. Captures outgoing mail instead of sending it.
 * Pass a handler to simulate failures. Call stop() to restore normal delivery.
 */
function captureMail(handler) {
  if (env.isProduction) {
    throw new Error('Mail capture is not available in production');
  }
  const outbox = [];
  testHandler = handler || ((message) => {
    outbox.push(message);
  });
  return {
    outbox,
    clear() {
      outbox.length = 0;
    },
    stop() {
      testHandler = null;
    },
  };
}

module.exports = {
  escapeHtml,
  isMailConfigured,
  missingMailConfig,
  sendMail,
  captureMail,
};

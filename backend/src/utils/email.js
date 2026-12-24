const crypto = require('crypto');
const nodemailer = require('nodemailer');

let transporter = null;

function configuredSender() {
  const raw = String(process.env.EMAIL_FROM || '').trim();
  const match = raw.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const email = String(process.env.BREVO_SENDER_EMAIL || (match ? match[2] : raw.includes('@') ? raw : process.env.SMTP_USER || '')).trim();
  const name = String(process.env.BREVO_SENDER_NAME || (match && match[1]) || 'MyToolbox').trim();
  return { email, name };
}

function emailFrom() {
  const sender = configuredSender();
  return sender.email ? sender.name + ' <' + sender.email + '>' : 'MyToolbox';
}

function isEmailConfigured() {
  if (String(process.env.BREVO_API_KEY || '').trim()) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredSender().email);
  }
  return Boolean((process.env.SMTP_USER || '').trim() && (process.env.SMTP_PASS || '').replace(/\s/g, ''));
}

function getEmailProvider() {
  return String(process.env.BREVO_API_KEY || '').trim() ? 'Brevo API' : 'Gmail SMTP';
}

function getTransporter() {
  if (!isEmailConfigured()) {
    throw new Error('Email is not configured. Set BREVO_API_KEY and BREVO_SENDER_EMAIL (recommended), or SMTP_USER and SMTP_PASS.');
  }
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER.trim(),
        pass: process.env.SMTP_PASS.replace(/\s/g, '')
      },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000
    });
  }
  return transporter;
}

function parseAddresses(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map(function (item) {
    if (item && typeof item === 'object' && item.email) {
      return { email: String(item.email).trim(), ...(item.name ? { name: String(item.name).trim() } : {}) };
    }
    const raw = String(item).trim();
    const match = raw.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
    if (match) return { email: match[2].trim(), ...(match[1].trim() ? { name: match[1].trim() } : {}) };
    return { email: raw };
  }).filter(function (item) { return item.email; });
}

async function sendViaBrevo(message) {
  const apiKey = String(process.env.BREVO_API_KEY || '').trim();
  if (!apiKey) throw new Error('BREVO_API_KEY is missing.');

  const sender = configuredSender();
  if (!sender.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender.email)) {
    throw new Error('Set BREVO_SENDER_EMAIL to an email address verified in your Brevo account.');
  }

  const to = parseAddresses(message.to);
  if (!to.length) throw new Error('Email recipient is missing or invalid.');

  const payload = { sender: sender, to: to, subject: String(message.subject || '') };
  if (message.html) payload.htmlContent = String(message.html);
  if (message.text) payload.textContent = String(message.text);
  if (!payload.htmlContent && !payload.textContent) {
    throw new Error('Email message must include HTML or plain-text content.');
  }

  const cc = parseAddresses(message.cc);
  const bcc = parseAddresses(message.bcc);
  const replyTo = parseAddresses(message.replyTo);
  if (cc.length) payload.cc = cc;
  if (bcc.length) payload.bcc = bcc;
  if (replyTo.length) payload.replyTo = replyTo[0];

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { accept: 'application/json', 'api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });

  const responseText = await response.text();
  let responseBody = {};
  try { responseBody = responseText ? JSON.parse(responseText) : {}; } catch (error) {}
  if (!response.ok) {
    const detail = responseBody.message || responseBody.code || responseText || ('HTTP ' + response.status);
    throw new Error('Brevo API error (' + response.status + '): ' + String(detail).slice(0, 500));
  }
  return { messageId: responseBody.messageId || null, response: responseBody };
}

async function sendEmail(message) {
  if (String(process.env.BREVO_API_KEY || '').trim()) return sendViaBrevo(message);
  return getTransporter().sendMail({ from: message.from || emailFrom(), ...message });
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
  });
}

function frontendBaseUrl() {
  const configured = process.env.FRONTEND_URL || (process.env.FRONTEND_URLS || '').split(',')[0];
  return String(configured || 'https://mytoolbox-1.onrender.com').trim().replace(/\/$/, '');
}

function unsubscribeToken(user) {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('Set EMAIL_UNSUBSCRIBE_SECRET (32+ characters) or JWT_SECRET.');
  const signature = crypto.createHmac('sha256', secret).update(user.id + ':' + user.email).digest('hex');
  return Buffer.from(user.id + ':' + signature).toString('base64url');
}

function verifyUnsubscribeToken(token, user) {
  try {
    const decoded = Buffer.from(String(token || ''), 'base64url').toString('utf8');
    const splitAt = decoded.lastIndexOf(':');
    if (splitAt < 1) return false;
    const userId = decoded.slice(0, splitAt);
    const supplied = decoded.slice(splitAt + 1);
    if (userId !== user.id) return false;
    const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
    if (!secret || secret.length < 32) return false;
    const expected = crypto.createHmac('sha256', secret).update(user.id + ':' + user.email).digest('hex');
    const a = Buffer.from(supplied, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (error) {
    return false;
  }
}

function makeUnsubscribeUrl(user) {
  return frontendBaseUrl() + '/unsubscribe?token=' + encodeURIComponent(unsubscribeToken(user));
}

async function sendWelcomeEmail(user) {
  if (!isEmailConfigured()) {
    console.warn('Welcome email skipped: configure Brevo API or SMTP credentials.');
    return { skipped: true };
  }
  const name = escapeHtml(user.fullName || 'Teacher');
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937;max-width:640px;margin:auto">' +
    '<h1 style="color:#176b3a">Welcome to MyToolbox, ' + name + '!</h1>' +
    '<p>Your account has been created successfully.</p>' +
    '<p>You can now use MyToolbox to create teaching resources, including CBC and OBC lesson plans, schemes of work, notes and assessments.</p>' +
    '<p>Sign in to your account and start preparing your teaching materials.</p>' +
    '<p>Thank you for joining MyToolbox.</p><p style="margin-top:28px">The MyToolbox Team</p></div>';
  const mail = await sendEmail({
    to: user.email,
    subject: 'Welcome to MyToolbox',
    html: html,
    text: 'Welcome to MyToolbox, ' + (user.fullName || 'Teacher') + '! Your account has been created successfully. Sign in to create lesson plans, schemes of work, notes and assessments. Thank you for joining MyToolbox.'
  });
  return { messageId: mail.messageId };
}

async function sendPasswordResetEmail(email, resetUrl) {
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937"><h2>Reset your MyToolbox password</h2>' +
    '<p>You requested a password reset.</p><p><a href="' + escapeHtml(resetUrl) + '">Reset your password</a></p>' +
    '<p>This link expires in 30 minutes. If you did not request this, ignore this email.</p></div>';
  return sendEmail({
    to: email,
    subject: 'Reset your MyToolbox password',
    html: html,
    text: 'You requested a MyToolbox password reset. Open this link within 30 minutes: ' + resetUrl
  });
}

function buildBroadcastEmail(user, subject, message) {
  const safeName = escapeHtml(user.fullName || 'Teacher');
  const safeSubject = escapeHtml(subject);
  const paragraphs = String(message).split(/\r?\n/).map(escapeHtml).join('<br>');
  const unsubscribeUrl = makeUnsubscribeUrl(user);
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937;max-width:640px;margin:auto">' +
    '<div style="background:#176b3a;color:#fff;padding:18px 24px;border-radius:8px 8px 0 0"><strong style="font-size:20px">MyToolbox</strong></div>' +
    '<div style="padding:24px;border:1px solid #e5e7eb;border-top:0"><p>Hello ' + safeName + ',</p>' +
    '<h2 style="color:#176b3a">' + safeSubject + '</h2><p>' + paragraphs + '</p>' +
    '<p style="margin-top:28px">Regards,<br><strong>MyToolbox Team</strong></p></div>' +
    '<div style="font-size:12px;color:#6b7280;padding:16px 24px">You are receiving this message because you have a MyToolbox account. ' +
    '<a href="' + unsubscribeUrl + '">Unsubscribe from email updates</a>.</div></div>';

  return {
    from: emailFrom(),
    to: user.email,
    subject: subject,
    html: html,
    text: 'Hello ' + (user.fullName || 'Teacher') + '\n\n' + subject + '\n\n' + message +
      '\n\nRegards,\nMyToolbox Team\n\nUnsubscribe from email updates: ' + unsubscribeUrl,
    headers: { 'List-Unsubscribe': '<' + unsubscribeUrl + '>' }
  };
}

module.exports = {
  isEmailConfigured: isEmailConfigured,
  getEmailProvider: getEmailProvider,
  sendEmail: sendEmail,
  sendWelcomeEmail: sendWelcomeEmail,
  sendPasswordResetEmail: sendPasswordResetEmail,
  buildBroadcastEmail: buildBroadcastEmail,
  verifyUnsubscribeToken: verifyUnsubscribeToken
};

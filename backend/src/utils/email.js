const crypto = require('crypto');
const nodemailer = require('nodemailer');

let transporter = null;

function emailFrom() {
  return process.env.EMAIL_FROM || process.env.SMTP_USER || 'richtechtech1914@gmail.com';
}

function isEmailConfigured() {
  return Boolean(
    (process.env.SMTP_USER || '').trim() &&
    (process.env.SMTP_PASS || '').replace(/\s/g, '')
  );
}

function getTransporter() {
  if (!isEmailConfigured()) {
    throw new Error('Email is not configured. Add SMTP_USER and SMTP_PASS to the backend Render service.');
  }

  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER.trim(),
        // Google displays App Passwords with spaces; strip them before authentication.
        pass: process.env.SMTP_PASS.replace(/\s/g, '')
      },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000
    });
  }
  return transporter;
}

async function sendEmail(message) {
  return getTransporter().sendMail({
    from: message.from || emailFrom(),
    ...message
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function frontendBaseUrl() {
  const configured = process.env.FRONTEND_URL || (process.env.FRONTEND_URLS || '').split(',')[0];
  return String(configured || 'https://mytoolbox-1.onrender.com').trim().replace(/\/$/, '');
}

function unsubscribeToken(user) {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('Set EMAIL_UNSUBSCRIBE_SECRET (32+ characters) or JWT_SECRET.');
  const signature = crypto.createHmac('sha256', secret).update(`${user.id}:${user.email}`).digest('hex');
  return Buffer.from(`${user.id}:${signature}`).toString('base64url');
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
    const expected = crypto.createHmac('sha256', secret).update(`${user.id}:${user.email}`).digest('hex');
    const a = Buffer.from(supplied, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function makeUnsubscribeUrl(user) {
  return `${frontendBaseUrl()}/unsubscribe?token=${encodeURIComponent(unsubscribeToken(user))}`;
}

async function sendWelcomeEmail(user) {
  if (!isEmailConfigured()) {
    console.warn('Welcome email skipped: SMTP_USER or SMTP_PASS is not configured.');
    return { skipped: true };
  }

  const name = escapeHtml(user.fullName || 'Teacher');
  const mail = await sendEmail({
    to: user.email,
    subject: 'Welcome to MyToolbox',
    html: `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937;max-width:640px;margin:auto"><h1 style="color:#176b3a">Welcome to MyToolbox, ${name}!</h1><p>Your account has been created successfully.</p><p>You can now use MyToolbox to create teaching resources, including CBC and OBC lesson plans, schemes of work, notes and assessments.</p><p>Sign in to your account and start preparing your teaching materials.</p><p>Thank you for joining MyToolbox.</p><p style="margin-top:28px">The MyToolbox Team</p></div>`,
    text: `Welcome to MyToolbox, ${user.fullName || 'Teacher'}! Your account has been created successfully. Sign in to create lesson plans, schemes of work, notes and assessments. Thank you for joining MyToolbox.`
  });
  return { messageId: mail.messageId };
}

async function sendPasswordResetEmail(email, resetUrl) {
  return sendEmail({
    to: email,
    subject: 'Reset your MyToolbox password',
    html: `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937"><h2>Reset your MyToolbox password</h2><p>You requested a password reset.</p><p><a href="${escapeHtml(resetUrl)}">Reset your password</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p></div>`,
    text: `You requested a MyToolbox password reset. Open this link within 30 minutes: ${resetUrl}`
  });
}

function buildBroadcastEmail(user, subject, message) {
  const safeName = escapeHtml(user.fullName || 'Teacher');
  const safeSubject = escapeHtml(subject);
  const paragraphs = String(message).split(/\r?\n/).map(line => escapeHtml(line)).join('<br>');
  const unsubscribeUrl = makeUnsubscribeUrl(user);
  return {
    from: emailFrom(),
    to: user.email,
    subject,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#1f2937;max-width:640px;margin:auto"><div style="background:#176b3a;color:#fff;padding:18px 24px;border-radius:8px 8px 0 0"><strong style="font-size:20px">MyToolbox</strong></div><div style="padding:24px;border:1px solid #e5e7eb;border-top:0"><p>Hello ${safeName},</p><h2 style="color:#176b3a">${safeSubject}</h2><p>${paragraphs}</p><p style="margin-top:28px">Regards,<br><strong>MyToolbox Team</strong></p></div><div style="font-size:12px;color:#6b7280;padding:16px 24px">You are receiving this message because you have a MyToolbox account. <a href="${unsubscribeUrl}">Unsubscribe from email updates</a>.</div></div>`,
    text: `Hello ${user.fullName || 'Teacher'},\n\n${subject}\n\n${message}\n\nRegards,\nMyToolbox Team\n\nUnsubscribe from email updates: ${unsubscribeUrl}`,
    headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>` }
  };
}

module.exports = {
  isEmailConfigured,
  sendEmail,
  sendWelcomeEmail,
  sendPasswordResetEmail,
  buildBroadcastEmail,
  verifyUnsubscribeToken
};

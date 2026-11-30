import nodemailer from 'nodemailer';
import { config } from '../config/index.js';

export function isSmtpConfigured(smtpConfig = config.smtp) {
  return Boolean(smtpConfig?.host && smtpConfig?.user && smtpConfig?.pass);
}

const PURPOSE_LABELS = {
  register: 'Create Your Tiwari Jewellers Account',
  login: 'Sign In Verification Code',
  reset: 'Reset Your Account Password'
};

export async function sendOtpEmail({ to, otp, purpose = 'register', name = '' }, options = {}) {
  const smtpConfig = options.smtpConfig || config.smtp;
  if (!isSmtpConfigured(smtpConfig)) {
    const err = new Error('Email OTP service is not configured on server. Please set SMTP_USER and SMTP_PASS (Gmail App Password) in server/.env.');
    err.status = 503;
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const isLocalTestSmtp = smtpConfig.host === '127.0.0.1' || smtpConfig.host === 'localhost';
  const transporter = options.transporter || nodemailer.createTransport({
    host: smtpConfig.host,
    port: Number(smtpConfig.port || 587),
    secure: Boolean(smtpConfig.secure),
    auth: {
      user: smtpConfig.user,
      pass: smtpConfig.pass
    },
    ...(isLocalTestSmtp && !smtpConfig.secure ? { ignoreTLS: true } : {})
  });

  const heading = PURPOSE_LABELS[purpose] || 'Gmail Verification Code';
  const greeting = name ? `Dear ${name},` : 'Dear Patron,';

  const text = [
    `${greeting}`,
    '',
    `Your Tiwari Jewellers verification code is: ${otp}`,
    '',
    'This code expires in 10 minutes. Do not share this code with anyone.',
    '',
    'Tiwari Jewellers – Halwai Khana Rd, Dholpur, Rajasthan 328001'
  ].join('\n');

  const html = `
    <div style="font-family: Georgia, serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e8ddc8; border-radius: 16px; background: #faf7f0; color: #2b211f;">
      <div style="text-align: center; padding-bottom: 16px; border-bottom: 1px solid #e8ddc8;">
        <h2 style="margin: 0; color: #641e2b; letter-spacing: 2px;">TIWARI JWELLERS</h2>
        <p style="margin: 4px 0 0; font-size: 11px; color: #9a7b3e; text-transform: uppercase; letter-spacing: 2px;">Elegance That Lasts Forever</p>
      </div>
      <div style="padding: 20px 0; font-family: Arial, sans-serif; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">${greeting}</p>
        <p>Use the 6-digit verification code below for <strong>${heading}</strong>:</p>
        <div style="text-align: center; margin: 24px 0;">
          <span style="display: inline-block; padding: 14px 28px; background: #641e2b; color: #f3e5ab; font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 8px; border-radius: 12px;">
            ${otp}
          </span>
        </div>
        <p style="font-size: 12px; color: #665855;">This code is valid for <strong>10 minutes</strong>. If you did not request this code, please ignore this email.</p>
      </div>
      <div style="padding-top: 12px; border-top: 1px solid #e8ddc8; font-family: Arial, sans-serif; font-size: 11px; color: #7c6f6b; text-align: center;">
        Halwai Khana Rd, Hardev Nagar, Dholpur, Rajasthan 328001
      </div>
    </div>
  `;

  return transporter.sendMail({
    from: smtpConfig.from || smtpConfig.user,
    to,
    subject: `${otp} is your Tiwari Jewellers verification code`,
    text,
    html
  });
}

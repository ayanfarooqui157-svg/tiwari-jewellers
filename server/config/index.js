import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const serverDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: resolve(serverDirectory, '..', '.env') });
dotenv.config({ path: resolve(serverDirectory, '.env') });

const rawEnv = (process.env.NODE_ENV || '').toLowerCase();
const isProd = rawEnv === 'production';
const nodeEnv = isProd ? 'production' : 'development';
const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  throw new Error('JWT_SECRET is required. Set it in the server environment.');
}

export const config = {
  port: process.env.PORT || 5000,
  nodeEnv,
  isDev: !isProd,
  jwtSecret,
  corsOrigin: process.env.CORS_ORIGIN || '*',
  admin: {
    email: process.env.ADMIN_EMAIL || 'tiwarijewellersdholpur@gmail.com',
    password: process.env.ADMIN_PASSWORD || 'RoyalTiwari@Admin2026',
    name: process.env.ADMIN_NAME || 'Ashish Tiwari (Director)'
  },
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID || 'rzp_test_tiwarijewellers_demo',
    keySecret: process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret_demo'
  },
  mongodb: {
    uri: process.env.MONGO_URI || process.env.MONGODB_URI || null
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || ''
  },
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'TIWARI JWELLERS <tiwarijewellersdholpur@gmail.com>'
  },
  whatsapp: {
    notifyNumber: process.env.WHATSAPP_NOTIFY_NUMBER || '919352575398',
    provider: process.env.WHATSAPP_PROVIDER || '',
    metaToken: process.env.WHATSAPP_META_TOKEN || '',
    metaPhoneNumberId: process.env.WHATSAPP_META_PHONE_NUMBER_ID || '',
    metaTemplateName: process.env.WHATSAPP_META_TEMPLATE || '',
    metaLanguageCode: process.env.WHATSAPP_META_LANG || 'en',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioWhatsappFrom: process.env.TWILIO_WHATSAPP_FROM || '',
    callmebotApiKey: process.env.CALLMEBOT_API_KEY || '',
    webhookUrl: process.env.WHATSAPP_WEBHOOK_URL || ''
  }
};
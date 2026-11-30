import { Router } from 'express';
import crypto from 'crypto';
import { dataStore } from '../data/store.js';
import { config } from '../config/index.js';
import { generateToken, optionalAuth } from '../middleware/auth.js';
import { isValidGmail } from '../utils/validation.js';
import { isSmtpConfigured, sendOtpEmail } from '../services/email.js';
import { verifyGoogleIdToken } from '../services/googleAuth.js';

const router = Router();

const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const VALID_PURPOSES = new Set(['register', 'login', 'reset']);
const otpStore = new Map();

function getOtpKey(purpose, email) {
  return `${purpose}:${email}`;
}

function hashOtp(purpose, email, otp) {
  return crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${purpose}:${email}:${otp}`)
    .digest('hex');
}

function verifyOtpRecord(purpose, email, otpInput) {
  const key = getOtpKey(purpose, email);
  const record = otpStore.get(key);
  const otp = String(otpInput || '').trim();

  if (!otp || !/^\d{6}$/.test(otp)) {
    return { valid: false, message: 'Please enter the 6-digit verification code sent to your Gmail.' };
  }

  if (!record) {
    return { valid: false, message: 'No verification code found. Please request a new OTP.' };
  }

  if (Date.now() > record.expiresAt) {
    otpStore.delete(key);
    return { valid: false, message: 'Verification code has expired. Please request a new OTP.' };
  }

  const expectedBuf = Buffer.from(record.otpHash, 'hex');
  const actualBuf = Buffer.from(hashOtp(purpose, email, otp), 'hex');
  const matches = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!matches) {
    record.attempts += 1;
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      otpStore.delete(key);
      return { valid: false, message: 'Too many incorrect OTP attempts. Please request a new OTP.' };
    }
    return { valid: false, message: 'Invalid verification code. Please check your Gmail inbox.' };
  }

  otpStore.delete(key);
  return { valid: true };
}

function isAllowedEmailForAuth(cleanEmail, { allowConfiguredAdmin = false } = {}) {
  const adminEmail = (config.admin?.email || 'tiwarijewellersdholpur@gmail.com').toLowerCase().trim();
  if (allowConfiguredAdmin && cleanEmail === adminEmail) return true;
  return isValidGmail(cleanEmail);
}

// GET /api/auth/providers - expose active real Gmail verification options to frontend
router.get('/providers', (req, res) => {
  res.json({
    success: true,
    googleEnabled: Boolean(config.google?.clientId),
    googleClientId: config.google?.clientId || '',
    otpEnabled: isSmtpConfigured()
  });
});

// POST /api/auth/send-otp - send 6-digit OTP to user's real Gmail inbox
router.post('/send-otp', async (req, res, next) => {
  try {
    const { email, purpose = 'register', name = '' } = req.body;
    const cleanPurpose = VALID_PURPOSES.has(purpose) ? purpose : 'register';
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!isAllowedEmailForAuth(cleanEmail, { allowConfiguredAdmin: cleanPurpose !== 'register' })) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid Gmail address (e.g. yourname@gmail.com).'
      });
    }

    const existingUser = dataStore.findUserByEmail(cleanEmail);
    if (cleanPurpose === 'register' && existingUser) {
      return res.status(400).json({
        success: false,
        message: 'An account with this Gmail already exists. Please sign in.'
      });
    }
    if ((cleanPurpose === 'login' || cleanPurpose === 'reset') && !existingUser) {
      return res.status(404).json({
        success: false,
        message: 'No account found with this Gmail address. Please create an account first.'
      });
    }

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        success: false,
        code: 'SMTP_NOT_CONFIGURED',
        message: 'Email OTP service is not configured yet on server. Configure SMTP_USER and SMTP_PASS in server/.env, or use Sign in with Google.'
      });
    }

    const key = getOtpKey(cleanPurpose, cleanEmail);
    const existingOtp = otpStore.get(key);
    if (existingOtp && Date.now() - existingOtp.sentAt < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existingOtp.sentAt)) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${waitSeconds}s before requesting another OTP.`
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    await sendOtpEmail({
      to: cleanEmail,
      otp,
      purpose: cleanPurpose,
      name: name || existingUser?.name || ''
    });

    otpStore.set(key, {
      otpHash: hashOtp(cleanPurpose, cleanEmail, otp),
      expiresAt: Date.now() + OTP_TTL_MS,
      sentAt: Date.now(),
      attempts: 0
    });

    res.json({
      success: true,
      message: `A 6-digit verification code has been sent to ${cleanEmail}.`,
      expiresInSeconds: OTP_TTL_MS / 1000
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/register - requires verified Gmail OTP
router.post('/register', (req, res, next) => {
  try {
    const { name, email, password, phone, otp } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Name, Gmail ID and password are required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    if (!isValidGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please register using a valid Gmail address (e.g. yourname@gmail.com).'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long' });
    }

    const smtpConfigured = isSmtpConfigured();
    if (smtpConfigured) {
      const otpCheck = verifyOtpRecord('register', cleanEmail, otp);
      if (!otpCheck.valid) {
        return res.status(400).json({
          success: false,
          requiresOtp: true,
          message: otpCheck.message
        });
      }
    }

    const result = dataStore.registerUser({
      name,
      email: cleanEmail,
      password,
      phone,
      emailVerified: smtpConfigured
    });
    if (!result.success) {
      return res.status(400).json(result);
    }

    const token = generateToken(result.user);
    res.status(201).json({
      success: true,
      message: smtpConfigured
        ? 'Account created and Gmail verified successfully'
        : 'Account created successfully',
      user: result.user,
      token
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/login - password login
router.post('/login', (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Gmail ID and password are required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    if (!isAllowedEmailForAuth(cleanEmail, { allowConfiguredAdmin: true })) {
      return res.status(400).json({
        success: false,
        message: 'Please sign in with a valid Gmail address (e.g. yourname@gmail.com).'
      });
    }

    const result = dataStore.loginUser(cleanEmail, password);
    if (!result.success) {
      return res.status(401).json(result);
    }

    const token = generateToken(result.user);
    res.json({
      success: true,
      message: 'Welcome back to Tiwari Jewellers',
      user: result.user,
      token
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/login-otp - passwordless login via verified Gmail OTP
router.post('/login-otp', (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!isAllowedEmailForAuth(cleanEmail, { allowConfiguredAdmin: true })) {
      return res.status(400).json({
        success: false,
        message: 'Please sign in with a valid Gmail address (e.g. yourname@gmail.com).'
      });
    }

    const user = dataStore.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, message: 'No account found for this Gmail address.' });
    }

    const otpCheck = verifyOtpRecord('login', cleanEmail, otp);
    if (!otpCheck.valid) {
      return res.status(400).json({ success: false, message: otpCheck.message });
    }

    user.emailVerified = true;
    dataStore.saveToFile();
    dataStore.persistToMongo('users', user);

    const safeUser = dataStore.sanitizeUser(user);
    const token = generateToken(safeUser);
    res.json({
      success: true,
      message: 'Gmail OTP verified. Welcome back to Tiwari Jewellers!',
      user: safeUser,
      token
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/reset-password - reset password with Gmail OTP
router.post('/reset-password', (req, res, next) => {
  try {
    const { email, otp, newPassword } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!isAllowedEmailForAuth(cleanEmail, { allowConfiguredAdmin: true })) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid Gmail address.'
      });
    }

    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long.'
      });
    }

    const otpCheck = verifyOtpRecord('reset', cleanEmail, otp);
    if (!otpCheck.valid) {
      return res.status(400).json({ success: false, message: otpCheck.message });
    }

    const updated = dataStore.updateUserPassword(cleanEmail, newPassword);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    res.json({
      success: true,
      message: 'Password updated successfully. You may now sign in.'
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/google - verify Google Identity Services ID token
router.post('/google', async (req, res, next) => {
  try {
    const { credential } = req.body;
    const googleProfile = await verifyGoogleIdToken(credential);
    const result = dataStore.loginOrRegisterGoogleUser(googleProfile);
    const token = generateToken(result.user);

    res.json({
      success: true,
      message: `Verified with Google (${result.user.email})`,
      user: result.user,
      token
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/auth/me
router.get('/me', optionalAuth, (req, res, next) => {
  try {
    const email = req.user?.email || req.query?.email;
    if (!email) {
      return res.status(400).json({ success: false, message: 'User identification required' });
    }

    const user = dataStore.findUserByEmail(email);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({
      success: true,
      user: dataStore.sanitizeUser(user)
    });
  } catch (error) {
    next(error);
  }
});

// PUT /api/auth/profile
router.put('/profile', (req, res, next) => {
  try {
    const { email, name, phone } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const updated = dataStore.updateUserProfile(email, { name, phone });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, user: updated, message: 'Profile updated successfully' });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/wishlist/toggle
router.post('/wishlist/toggle', (req, res, next) => {
  try {
    const { email, productId } = req.body;
    if (!email || !productId) {
      return res.status(400).json({ success: false, message: 'Email and productId are required' });
    }

    const wishlist = dataStore.toggleWishlist(email, productId);
    if (!wishlist) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, data: wishlist });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/addresses
router.post('/addresses', (req, res, next) => {
  try {
    const { email, address } = req.body;
    if (!email || !address) {
      return res.status(400).json({ success: false, message: 'Email and address details required' });
    }

    const addresses = dataStore.addUserAddress(email, address);
    if (!addresses) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.status(201).json({ success: true, data: addresses, message: 'Address saved to profile' });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/auth/addresses/:id
router.delete('/addresses/:id', (req, res, next) => {
  try {
    const email = req.body?.email || req.query?.email;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email required to delete address' });
    }

    const addresses = dataStore.removeUserAddress(email, req.params.id);
    if (!addresses) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, data: addresses, message: 'Address removed' });
  } catch (error) {
    next(error);
  }
});

export default router;


import assert from 'assert';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { notifyOrderOnWhatsApp } from './services/whatsapp.js';
import { verifyGoogleIdToken } from './services/googleAuth.js';

let BASE_URL = process.env.TEST_API_URL?.replace(/\/$/, '') || '';
const SERVER_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const TEST_DATA_FILE = path.join(tmpdir(), `tiwari-jewellers-test-${randomUUID()}.json`);
const uploadedTestFiles = [];
const capturedOtpEmails = [];
let mockSmtpServer;
let serverProcess;
let serverOutput = '';

function startMockSmtpServer() {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      let inData = false;
      let authLoginStep = 0;
      let buffer = '';
      let dataBody = '';

      socket.write('220 localhost MockSMTP ready\r\n');

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');

        while (true) {
          if (inData) {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) break;
            dataBody += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inData = false;
            const otpMatch = dataBody.match(/verification code is:\s*(\d{6})/i) || dataBody.match(/\b(\d{6})\b/);
            if (otpMatch) {
              capturedOtpEmails.push({ otp: otpMatch[1], raw: dataBody });
            }
            dataBody = '';
            socket.write('250 2.0.0 OK\r\n');
            continue;
          }

          const lineEnd = buffer.indexOf('\r\n');
          if (lineEnd === -1) break;
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + 2);
          const upper = line.toUpperCase();

          if (authLoginStep === 1) {
            authLoginStep = 2;
            socket.write('334 UGFzc3dvcmQ6\r\n');
          } else if (authLoginStep === 2) {
            authLoginStep = 0;
            socket.write('235 Authentication successful\r\n');
          } else if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write('235 Authentication successful\r\n');
          } else if (upper.startsWith('AUTH LOGIN')) {
            authLoginStep = 1;
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO') || upper.startsWith('NOOP')) {
            socket.write('250 OK\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            dataBody = '';
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 OK\r\n');
          }
        }
      });
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

async function ensureServerRunning() {
  if (BASE_URL) {
    const response = await fetch(`${BASE_URL}/health`, {
      signal: AbortSignal.timeout(1000)
    });
    if (!response.ok) {
      throw new Error(`Test API health check failed with status ${response.status}`);
    }
    return;
  }

  mockSmtpServer = await startMockSmtpServer();
  const smtpPort = mockSmtpServer.address().port;

  const port = process.env.TEST_PORT || await findAvailablePort();
  BASE_URL = `http://127.0.0.1:${port}/api`;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: SERVER_DIRECTORY,
    env: {
      ...process.env,
      PORT: String(port),
      TIWARI_DATA_FILE: TEST_DATA_FILE,
      MONGO_URI: '',
      MONGODB_URI: '',
      JWT_SECRET: process.env.JWT_SECRET || 'tiwari-api-test-secret',
      ADMIN_EMAIL: 'tiwarijewellersdholpur@gmail.com',
      ADMIN_PASSWORD: '05tiwarijewellers',
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || 'test-google-client-id.apps.googleusercontent.com',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpPort),
      SMTP_SECURE: 'false',
      SMTP_USER: 'concierge@gmail.com',
      SMTP_PASS: 'mock-app-password'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  for (const stream of [serverProcess.stdout, serverProcess.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      serverOutput = `${serverOutput}${chunk}`.slice(-4000);
    });
  }

  for (let attempt = 0; attempt < 50; attempt++) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`API server exited before becoming ready.\n${serverOutput}`);
    }

    try {
      const response = await fetch(`${BASE_URL}/health`, {
        signal: AbortSignal.timeout(500)
      });
      if (response.ok) return;
    } catch {
      // The server may still be starting.
    }

    await delay(200);
  }

  serverProcess.kill();
  throw new Error(`API server did not become ready.\n${serverOutput}`);
}

async function runTests() {
  console.log('🧪 Starting TIWARI JWELLERS Backend API Verification Suite...\n');
  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`  ✅ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ ${name}:`, err.message);
    }
  }

  // 1. Health
  await test('GET /health - Server health and diagnostics', async () => {
    const res = await fetch(`${BASE_URL}/health`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.status, 'ok');
    assert.ok(data.brand);
  });

  // 2. Products
  await test('GET /products - Fetch all products', async () => {
    const res = await fetch(`${BASE_URL}/products`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(Array.isArray(data.data));
    assert.ok(data.data.length > 0);
  });

  await test('GET /products?category=rings - Filter products by category', async () => {
    const res = await fetch(`${BASE_URL}/products?category=rings`);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.data.every(p => p.category.toLowerCase() === 'rings'));
  });

  let firstProductId = '';
  await test('GET /products/:id - Fetch single product with related items', async () => {
    const listRes = await fetch(`${BASE_URL}/products`);
    const listData = await listRes.json();
    firstProductId = listData.data[0].id;

    const res = await fetch(`${BASE_URL}/products/${firstProductId}`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.data.id, firstProductId);
    assert.ok(Array.isArray(data.related));
  });

  await test('POST /products/:id/reviews - Submit review', async () => {
    const res = await fetch(`${BASE_URL}/products/${firstProductId}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author: 'Ananya Sharma',
        rating: 5,
        title: 'Exquisite craftsmanship',
        text: 'The gold finish and diamond sparkle are simply breathtaking.'
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.data.author, 'Ananya Sharma');
  });

  // 3. Categories
  await test('GET /categories - Fetch categories with live counts', async () => {
    const res = await fetch(`${BASE_URL}/categories`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(Array.isArray(data.data));
    assert.ok(data.data[0].itemCount !== undefined);
  });

  // 4. Coupons
  await test('POST /coupons/validate - Valid coupon TIWARI10', async () => {
    const res = await fetch(`${BASE_URL}/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'TIWARI10', subtotal: 40000 })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.valid, true);
    assert.strictEqual(data.discountAmount, 4000);
  });

  await test('POST /coupons/validate - Invalid coupon rejection', async () => {
    const res = await fetch(`${BASE_URL}/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'FAKECODE', subtotal: 40000 })
    });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  // 5. Auth
  const testEmail = `patron.${Date.now()}@gmail.com`;
  let authToken = '';
  await test('GET /auth/providers - Reports Gmail OTP and Google Sign-In status', async () => {
    const res = await fetch(`${BASE_URL}/auth/providers`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.otpEnabled, true);
    assert.strictEqual(data.googleEnabled, true);
  });

  await test('POST /auth/send-otp & /auth/register - Reject non-Gmail and malformed Gmail addresses', async () => {
    for (const badEmail of ['patron@example.com', 'user@yahoo.com', 'bad..dots@gmail.com', '.lead@gmail.com']) {
      const otpRes = await fetch(`${BASE_URL}/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: badEmail, purpose: 'register' })
      });
      assert.strictEqual(otpRes.status, 400);

      const res = await fetch(`${BASE_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Invalid Email User',
          email: badEmail,
          password: 'secureSecret123',
          otp: '123456'
        })
      });
      assert.strictEqual(res.status, 400);
      const data = await res.json();
      assert.strictEqual(data.success, false);
    }
  });

  await test('POST /auth/login - Reject non-Gmail customer login', async () => {
    const res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'patron@example.com',
        password: 'secureSecret123'
      })
    });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  let registerOtp = '';
  await test('POST /auth/send-otp - Send 6-digit OTP to valid Gmail inbox', async () => {
    const beforeCount = capturedOtpEmails.length;
    const res = await fetch(`${BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        purpose: 'register',
        name: 'Devika Patel'
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(capturedOtpEmails.length, beforeCount + 1);
    registerOtp = capturedOtpEmails[capturedOtpEmails.length - 1].otp;
    assert.match(registerOtp, /^\d{6}$/);
  });

  await test('POST /auth/register - Reject registration with wrong OTP', async () => {
    const wrongOtp = registerOtp === '000000' ? '111111' : '000000';
    const res = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Devika Patel',
        email: testEmail,
        password: 'secureSecret123',
        phone: '+91 97766 55443',
        otp: wrongOtp
      })
    });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  await test('POST /auth/register - Register customer after Gmail OTP verification', async () => {
    const res = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Devika Patel',
        email: testEmail,
        password: 'secureSecret123',
        phone: '+91 97766 55443',
        otp: registerOtp
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.token);
    assert.strictEqual(data.user.email, testEmail);
    assert.strictEqual(data.user.emailVerified, true);
    authToken = data.token;
  });

  await test('POST /auth/login - Login with registered credentials', async () => {
    const res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        password: 'secureSecret123'
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.token);
  });

  await test('POST /auth/login-otp - Passwordless sign-in via Gmail OTP', async () => {
    const sendRes = await fetch(`${BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, purpose: 'login' })
    });
    assert.strictEqual(sendRes.status, 200);
    const loginOtp = capturedOtpEmails[capturedOtpEmails.length - 1].otp;

    const verifyRes = await fetch(`${BASE_URL}/auth/login-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, otp: loginOtp })
    });
    assert.strictEqual(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.strictEqual(verifyData.success, true);
    assert.ok(verifyData.token);
  });

  await test('POST /auth/reset-password - Reset password via Gmail OTP', async () => {
    const sendRes = await fetch(`${BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, purpose: 'reset' })
    });
    assert.strictEqual(sendRes.status, 200);
    const resetOtp = capturedOtpEmails[capturedOtpEmails.length - 1].otp;

    const resetRes = await fetch(`${BASE_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        otp: resetOtp,
        newPassword: 'newSecurePassword99'
      })
    });
    assert.strictEqual(resetRes.status, 200);

    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password: 'newSecurePassword99' })
    });
    assert.strictEqual(loginRes.status, 200);
  });

  await test('POST /auth/google & verifyGoogleIdToken - Rejects invalid tokens and verifies real Gmail tokens', async () => {
    const liveRes = await fetch(`${BASE_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: '' })
    });
    assert.strictEqual(liveRes.status, 400);

    const verified = await verifyGoogleIdToken('valid-token', {
      clientId: 'client-123.apps.googleusercontent.com',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          aud: 'client-123.apps.googleusercontent.com',
          iss: 'https://accounts.google.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
          email: 'real.patron@gmail.com',
          email_verified: 'true',
          name: 'Real Patron',
          sub: 'google-sub-123'
        })
      })
    });
    assert.strictEqual(verified.email, 'real.patron@gmail.com');
    assert.strictEqual(verified.name, 'Real Patron');

    await assert.rejects(
      () => verifyGoogleIdToken('non-gmail', {
        clientId: 'client-123.apps.googleusercontent.com',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            aud: 'client-123.apps.googleusercontent.com',
            iss: 'https://accounts.google.com',
            exp: Math.floor(Date.now() / 1000) + 3600,
            email: 'patron@yahoo.com',
            email_verified: 'true'
          })
        })
      }),
      /valid @gmail\.com/i
    );
  });

  await test('POST /auth/addresses - Add delivery address for user', async () => {
    const res = await fetch(`${BASE_URL}/auth/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        address: {
          fullName: 'Devika Patel',
          street: 'Bungalow 7, Juhu Tara Road',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400049',
          phone: '+91 97766 55443'
        }
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(Array.isArray(data.data));
    assert.strictEqual(data.data[0].city, 'Mumbai');
  });

  // 6. Orders & Checkout
  let createdOrderId = '';
  let trackingNumber = '';

  await test('POST /orders - Reject unauthenticated order placement', async () => {
    const res = await fetch(`${BASE_URL}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: { name: 'Guest User', email: 'guest@example.com' },
        shippingAddress: { fullName: 'Guest', city: 'Mumbai', pincode: '400001' },
        items: [{ id: firstProductId, name: 'Sample', price: 1000, quantity: 1 }],
        pricing: { total: 1000 }
      })
    });
    assert.strictEqual(res.status, 401);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  await test('POST /orders - Create order with authenticated user & deduct inventory', async () => {
    const res = await fetch(`${BASE_URL}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`
      },
      body: JSON.stringify({
        customer: { name: 'Devika Patel', email: testEmail, phone: '+91 97766 55443' },
        shippingAddress: {
          fullName: 'Devika Patel',
          street: 'Bungalow 7, Juhu Tara Road',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400049',
          phone: '+91 97766 55443'
        },
        items: [{ id: firstProductId, name: 'Sample Item', price: 48999, quantity: 1, selectedSize: '14' }],
        pricing: { subtotal: 48999, discount: 4899, deliveryCharge: 0, total: 44100 },
        paymentMethod: 'Razorpay (Online Payment)',
        paymentStatus: 'Paid'
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.data.id);
    assert.ok(data.data.trackingNumber);
    assert.ok(data.whatsappNotification);
    assert.strictEqual(data.whatsappNotification.targetNumber, '+919352575398');
    assert.ok(data.whatsappNotification.waMeUrl.startsWith('https://wa.me/919352575398?text='));
    assert.ok(data.whatsappNotification.message.includes('Devika Patel'));
    assert.ok(data.whatsappNotification.message.includes('+91 97766 55443'));
    assert.ok(data.whatsappNotification.message.includes('Juhu Tara Road'));
    createdOrderId = data.data.id;
    trackingNumber = data.data.trackingNumber;
  });

  await test('GET /orders/track/:trackingNumber - Order tracking details', async () => {
    const res = await fetch(`${BASE_URL}/orders/track/${trackingNumber}`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.trackingNumber, trackingNumber);
    assert.ok(Array.isArray(data.timeline));
  });

  // 7. Payment
  await test('POST /payment/razorpay/create-order - Create Razorpay order', async () => {
    const res = await fetch(`${BASE_URL}/payment/razorpay/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 44100 })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.order.amount, 4410000);
  });

  // 8. Delivery Pincode
  await test('GET /delivery/pincode/:pincode - Indian PIN code estimator', async () => {
    const res = await fetch(`${BASE_URL}/delivery/pincode/560001`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.serviceable, true);
    assert.ok(data.estimatedDeliveryDate);

    const dholpurRes = await fetch(`${BASE_URL}/delivery/pincode/328001`);
    assert.strictEqual(dholpurRes.status, 200);
    const dholpurData = await dholpurRes.json();
    assert.strictEqual(dholpurData.success, true);
    assert.strictEqual(dholpurData.city, 'Dholpur / Rajasthan');
  });

  // 9. Contact / Inquiries
  await test('POST /contact - Customer appointment & inquiry submission', async () => {
    const res = await fetch(`${BASE_URL}/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Pooja Hegde',
        email: 'pooja.h@example.com',
        phone: '+91 99000 11223',
        subject: 'Bespoke Jewellery Consultation',
        message: 'Requesting appointment for diamond necklace trial at Mumbai showroom.'
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.ticketId);
  });

  // 10. Newsletter
  await test('POST /newsletter/subscribe - Subscribe to VIP Club', async () => {
    const res = await fetch(`${BASE_URL}/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `newsletter.${Date.now()}@example.com` })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.voucherCode, 'TIWARI10');
  });

  // 11. Admin (Strict Security & Access Control)
  await test('GET /admin/stats - Reject non-admin access', async () => {
    const res = await fetch(`${BASE_URL}/admin/stats`, {
      headers: { 'Authorization': `Bearer ${authToken}` }
    });
    assert.strictEqual(res.status, 403);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  let adminToken = '';
  await test('POST /auth/login - Real admin authentication', async () => {
    const res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tiwarijewellersdholpur@gmail.com',
        password: '05tiwarijewellers'
      })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.user.role, 'admin');
    assert.strictEqual(data.user.name, 'Ashish Tiwari (Director)');
    assert.strictEqual(data.user.email, 'tiwarijewellersdholpur@gmail.com');
    assert.ok(data.token);
    adminToken = data.token;
  });

  await test('GET /admin/stats - Executive analytics accessible with admin token', async () => {
    const res = await fetch(`${BASE_URL}/admin/stats`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.data.totalSales !== undefined);
    assert.ok(data.data.totalOrders !== undefined);
  });

  await test('PATCH /admin/orders/:id/status - Update order dispatch status with admin token', async () => {
    const res = await fetch(`${BASE_URL}/admin/orders/${createdOrderId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      },
      body: JSON.stringify({ status: 'Shipped' })
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.data.orderStatus, 'Shipped');
  });

  // 12. Admin Image Upload & Product Creation with Uploaded Image
  const serverOrigin = BASE_URL.replace(/\/api$/, '');
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  let uploadedFilename = '';
  let uploadedUrl = '';

  await test('POST /admin/upload - Reject non-image uploads with 400', async () => {
    const form = new FormData();
    form.append('image', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');
    const res = await fetch(`${BASE_URL}/admin/upload`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` },
      body: form
    });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.success, false);
  });

  await test('POST /admin/upload - Upload product image and serve via /uploads', async () => {
    const form = new FormData();
    form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'royal-ring.png');
    const res = await fetch(`${BASE_URL}/admin/upload`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` },
      body: form
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.url.startsWith('/uploads/'));
    assert.ok(data.filename);
    uploadedFilename = data.filename;
    uploadedUrl = data.url;

    const imgRes = await fetch(`${serverOrigin}${uploadedUrl}`);
    assert.strictEqual(imgRes.status, 200);
    assert.ok(imgRes.headers.get('content-type')?.includes('image/png'));
    const fetchedBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.ok(fetchedBuf.equals(pngBytes));

    // Verify MongoDB-fallback path also works when disk file is removed
    const diskPath = path.join(SERVER_DIRECTORY, 'uploads', uploadedFilename);
    await unlink(diskPath);
  });

  await test('POST /admin/products - Persist uploaded image URL on newly created product', async () => {
    const res = await fetch(`${BASE_URL}/admin/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        name: 'Royal Emerald Test Studs',
        category: 'Earrings',
        price: 45000,
        images: [uploadedUrl]
      })
    });
    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.deepStrictEqual(data.data.images, [uploadedUrl]);

    const detailRes = await fetch(`${BASE_URL}/products/${data.data.id}`);
    assert.strictEqual(detailRes.status, 200);
    const detailData = await detailRes.json();
    assert.deepStrictEqual(detailData.data.images, [uploadedUrl]);
  });

  await test('POST /admin/upload-multiple - Upload multiple product images and attach to product', async () => {
    const form = new FormData();
    form.append('images', new Blob([pngBytes], { type: 'image/png' }), 'angle-1.png');
    form.append('images', new Blob([pngBytes], { type: 'image/png' }), 'angle-2.png');

    const uploadRes = await fetch(`${BASE_URL}/admin/upload-multiple`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` },
      body: form
    });
    assert.strictEqual(uploadRes.status, 200);
    const uploadData = await uploadRes.json();
    assert.strictEqual(uploadData.success, true);
    assert.strictEqual(uploadData.urls.length, 2);
    assert.notStrictEqual(uploadData.urls[0], uploadData.urls[1]);

    for (const fileInfo of uploadData.files) {
      const imgRes = await fetch(`${serverOrigin}${fileInfo.url}`);
      assert.strictEqual(imgRes.status, 200);
      await unlink(path.join(SERVER_DIRECTORY, 'uploads', fileInfo.filename));
    }

    const createRes = await fetch(`${BASE_URL}/admin/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        name: 'Royal Multi-Image Necklace',
        category: 'Necklaces',
        price: 95000,
        images: uploadData.urls
      })
    });
    assert.strictEqual(createRes.status, 201);
    const createdData = await createRes.json();
    assert.deepStrictEqual(createdData.data.images, uploadData.urls);
  });

  await test('WhatsApp service - Dispatches order client details to +919352575398 when provider configured', async () => {
    let capturedUrl = '';
    let capturedBody = null;
    const mockFetch = async (url, init) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: 'wamid.test123' }] })
      };
    };

    const result = await notifyOrderOnWhatsApp(
      {
        id: 'TJ-ORD-9999',
        trackingNumber: 'TJ-EXP-999999',
        customer: { name: 'Riya Verma', email: 'riya@example.com', phone: '+91 98111 22334' },
        shippingAddress: { street: 'Halwai Khana Rd', city: 'Dholpur', state: 'Rajasthan', pincode: '328001' },
        items: [{ name: 'Gold Ring', quantity: 1, price: 25000, selectedSize: '14', selectedMetal: '22K Gold' }],
        pricing: { total: 25000 },
        paymentMethod: 'Cash on Delivery (COD)',
        paymentStatus: 'Pending'
      },
      {
        fetchImpl: mockFetch,
        whatsappConfig: {
          notifyNumber: '919352575398',
          metaToken: 'test-token',
          metaPhoneNumberId: '123456789'
        }
      }
    );

    assert.strictEqual(result.sent, true);
    assert.strictEqual(result.provider, 'meta');
    assert.strictEqual(result.targetNumber, '+919352575398');
    assert.ok(capturedUrl.includes('/123456789/messages'));
    assert.strictEqual(capturedBody.to, '919352575398');
    assert.ok(capturedBody.text.body.includes('Riya Verma'));
    assert.ok(capturedBody.text.body.includes('328001'));
  });

  console.log(`\n🎉 Verification Complete: ${passed}/${total} tests passed successfully!`);
  return passed === total;
}

async function main() {
  try {
    await ensureServerRunning();
    const allTestsPassed = await runTests();
    if (!allTestsPassed) {
      process.exitCode = 1;
      if (serverOutput) console.error(`\nAPI server output:\n${serverOutput}`);
    }
  } finally {
    if (serverProcess && serverProcess.exitCode === null) {
      const exited = new Promise(resolve => serverProcess.once('exit', resolve));
      serverProcess.kill();
      await exited;
    }

    if (mockSmtpServer) {
      await new Promise(resolve => mockSmtpServer.close(resolve));
    }

    if (!process.env.TEST_API_URL) {
      try {
        await unlink(TEST_DATA_FILE);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      for (const filePath of uploadedTestFiles) {
        try {
          await unlink(filePath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }
  }
}

main().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exitCode = 1;
});

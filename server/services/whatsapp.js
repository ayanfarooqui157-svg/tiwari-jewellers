import { config } from '../config/index.js';

export function normalizeWhatsAppDigits(rawPhone = '919352575398') {
  const digits = String(rawPhone).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || '919352575398';
}

export function formatOrderWhatsAppMessage(order) {
  const customer = order?.customer || {};
  const address = order?.shippingAddress || {};
  const pricing = order?.pricing || {};
  const items = Array.isArray(order?.items) ? order.items : [];

  const addressLine = [
    address.street,
    address.city,
    address.state,
    address.pincode
  ].filter(Boolean).join(', ') || 'Not provided';

  const itemsLines = items.length > 0
    ? items.map((item, idx) => {
        const specs = [item.selectedSize, item.selectedMetal].filter(Boolean).join(', ');
        const qty = item.quantity || 1;
        const lineTotal = Number(item.price || 0) * qty;
        return `${idx + 1}. ${item.name}${specs ? ` (${specs})` : ''} x${qty} - ₹${lineTotal.toLocaleString('en-IN')}`;
      }).join('\n')
    : 'No items listed';

  return [
    'NEW ORDER - TIWARI JWELLERS',
    `Order ID: ${order?.id || 'N/A'}`,
    `Tracking: ${order?.trackingNumber || 'Pending'}`,
    '',
    'Client Details:',
    `Name: ${customer.name || address.fullName || 'Not provided'}`,
    `Phone: ${address.phone || customer.phone || 'Not provided'}`,
    `Email: ${customer.email || 'Not provided'}`,
    `Address: ${addressLine}`,
    '',
    'Items Ordered:',
    itemsLines,
    '',
    `Total Payable: ₹${Number(pricing.total || 0).toLocaleString('en-IN')}`,
    `Payment: ${order?.paymentMethod || 'N/A'} (${order?.paymentStatus || 'Pending'})`,
    `Gift Packaging: ${order?.giftPackaging ? 'Yes' : 'No'}`
  ].join('\n');
}

export function buildWhatsAppLink(phoneDigits, message) {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`;
}

async function sendViaMeta(waConfig, phoneDigits, message, fetchImpl) {
  const endpoint = `https://graph.facebook.com/v21.0/${waConfig.metaPhoneNumberId}/messages`;
  const payload = waConfig.metaTemplateName
    ? {
        messaging_product: 'whatsapp',
        to: phoneDigits,
        type: 'template',
        template: {
          name: waConfig.metaTemplateName,
          language: { code: waConfig.metaLanguageCode || 'en' },
          ...(waConfig.metaTemplateName !== 'hello_world'
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: [{ type: 'text', text: message.slice(0, 1024) }]
                  }
                ]
              }
            : {})
        }
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phoneDigits,
        type: 'text',
        text: { preview_url: false, body: message }
      };

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${waConfig.metaToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Meta WhatsApp API failed with status ${res.status}`);
  }
  return { provider: 'meta', messageId: data?.messages?.[0]?.id || null };
}

async function sendViaTwilio(waConfig, phoneDigits, message, fetchImpl) {
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${waConfig.twilioAccountSid}/Messages.json`;
  const from = waConfig.twilioWhatsappFrom.startsWith('whatsapp:')
    ? waConfig.twilioWhatsappFrom
    : `whatsapp:${waConfig.twilioWhatsappFrom}`;
  const auth = Buffer.from(`${waConfig.twilioAccountSid}:${waConfig.twilioAuthToken}`).toString('base64');

  const body = new URLSearchParams({
    From: from,
    To: `whatsapp:+${phoneDigits}`,
    Body: message
  });

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body.toString(),
    signal: AbortSignal.timeout(5000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Twilio WhatsApp API failed with status ${res.status}`);
  }
  return { provider: 'twilio', messageId: data?.sid || null };
}

async function sendViaCallMeBot(waConfig, phoneDigits, message, fetchImpl) {
  const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phoneDigits)}&text=${encodeURIComponent(message)}&apikey=${encodeURIComponent(waConfig.callmebotApiKey)}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) {
    throw new Error(`CallMeBot WhatsApp API failed with status ${res.status}`);
  }
  return { provider: 'callmebot', messageId: null };
}

async function sendViaWebhook(waConfig, phoneDigits, message, order, fetchImpl) {
  const res = await fetchImpl(waConfig.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: `+${phoneDigits}`,
      phoneDigits,
      message,
      order
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) {
    throw new Error(`WhatsApp webhook failed with status ${res.status}`);
  }
  return { provider: 'webhook', messageId: null };
}

export async function notifyOrderOnWhatsApp(order, options = {}) {
  const waConfig = options.whatsappConfig || config.whatsapp || {};
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const phoneDigits = normalizeWhatsAppDigits(waConfig.notifyNumber);
  const message = formatOrderWhatsAppMessage(order);
  const waMeUrl = buildWhatsAppLink(phoneDigits, message);

  const selectedProvider = (waConfig.provider || '').toLowerCase();
  const useMeta = selectedProvider === 'meta' || (!selectedProvider && waConfig.metaToken && waConfig.metaPhoneNumberId);
  const useTwilio = selectedProvider === 'twilio' || (!selectedProvider && waConfig.twilioAccountSid && waConfig.twilioAuthToken && waConfig.twilioWhatsappFrom);
  const useCallMeBot = selectedProvider === 'callmebot' || (!selectedProvider && waConfig.callmebotApiKey);
  const useWebhook = selectedProvider === 'webhook' || (!selectedProvider && waConfig.webhookUrl);

  if (!useMeta && !useTwilio && !useCallMeBot && !useWebhook) {
    console.info(`📲 WhatsApp alert prepared for +${phoneDigits} (Order ${order?.id}). Set WhatsApp API credentials in server/.env for automatic background sending.`);
    return {
      sent: false,
      configured: false,
      provider: 'none',
      targetNumber: `+${phoneDigits}`,
      waMeUrl,
      message,
      reason: 'WhatsApp API credentials not configured on server'
    };
  }

  try {
    let result;
    if (useMeta) result = await sendViaMeta(waConfig, phoneDigits, message, fetchImpl);
    else if (useTwilio) result = await sendViaTwilio(waConfig, phoneDigits, message, fetchImpl);
    else if (useCallMeBot) result = await sendViaCallMeBot(waConfig, phoneDigits, message, fetchImpl);
    else result = await sendViaWebhook(waConfig, phoneDigits, message, order, fetchImpl);

    console.log(`📲 WhatsApp order alert sent to +${phoneDigits} via ${result.provider} for Order ${order?.id}`);
    return {
      sent: true,
      configured: true,
      provider: result.provider,
      messageId: result.messageId,
      targetNumber: `+${phoneDigits}`,
      waMeUrl,
      message
    };
  } catch (err) {
    console.warn(`⚠️ Failed to send WhatsApp alert to +${phoneDigits} for Order ${order?.id}:`, err.message);
    return {
      sent: false,
      configured: true,
      provider: selectedProvider || 'auto',
      targetNumber: `+${phoneDigits}`,
      waMeUrl,
      message,
      reason: err.message
    };
  }
}

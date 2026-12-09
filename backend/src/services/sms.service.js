import config from '../config/env.js';

function isSmsEnabled() {
  return config.sms.enabled
    && config.sms.apiUrl
    && config.sms.apiKey
    && config.sms.senderId;
}

async function sendSms({ to, message }) {
  if (!isSmsEnabled()) {
    return { sent: false, skipped: true };
  }

  const url = config.sms.apiUrl;
  const body = JSON.stringify({
    to,
    senderId: config.sms.senderId,
    message,
  });

  const headers = {
    'Content-Type': 'application/json',
  };

  if (config.sms.authHeader && config.sms.authPrefix) {
    headers[config.sms.authHeader] = `${config.sms.authPrefix}${config.sms.apiKey}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`SMS API error: ${response.status} ${response.statusText} ${errorText}`);
    }

    return { sent: true };
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new Error('SMS request timeout');
    }
    throw error;
  }
}

export { isSmsEnabled, sendSms };
export default { isSmsEnabled, sendSms };

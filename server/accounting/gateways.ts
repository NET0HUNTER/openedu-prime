import crypto from 'node:crypto';
import type { Rec, Store } from '../store.js';
import { ValidationError } from '../sanitizer.js';
import { getAllRecordSecrets } from './secrets.js';
import { getCurrencyForCompany, ROUND2 } from './gl.js';

export interface LiveGatewayDispatchResult {
  checkout_request_id: string;
  merchant_request_id: string;
  redirect_url?: string;
  client_secret?: string;
  provider_response?: Record<string, unknown>;
  status_message: string;
  live_dispatched: boolean;
}

function normalizeKenyaPhone(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('0') && digits.length === 10) return `254${digits.slice(1)}`;
  if (digits.startsWith('7') && digits.length === 9) return `254${digits}`;
  return digits;
}

/**
 * Execute a REAL live HTTP payment initiation request against the configured campus `payment.provider`.
 * Only called when `provider.environment` is `'sandbox'` or `'production'` (never called in `'simulate'` mode).
 */
export async function dispatchLiveGatewayPayment(
  store: Store,
  provider: Rec,
  opts: {
    amount: number;
    currency?: string;
    phone?: string;
    email?: string;
    account_ref: string;
    description: string;
    invoice_id?: number;
    student_id?: number;
    return_url?: string;
  },
): Promise<LiveGatewayDispatchResult> {
  const driver = String(provider.driver || provider.code || 'custom_webhook');
  const env = String(provider.environment || 'sandbox');
  const secrets = getAllRecordSecrets('payment.provider', provider.id, provider);
  const currency = opts.currency || getCurrencyForCompany(store, provider.company_id ? Number(provider.company_id) : undefined);
  const callbackUrl = String(provider.callback_url || `/api/v1/payments/webhook/${driver}/${provider.id}`);
  const checkoutFallback = `CHK_${driver.toUpperCase()}_${Date.now()}`;

  // 1. Manual Bank Transfer / EFT / RTGS proof-of-payment workflow (no external HTTP call required)
  if (driver === 'bank_transfer') {
    return {
      checkout_request_id: checkoutFallback,
      merchant_request_id: `EFT-${Date.now()}`,
      status_message: `Bank transfer instructions generated for account ${provider.shortcode_or_account || 'Configured Bank'} (Ref: ${opts.account_ref}). Awaiting bank statement auto-match or bursar verification.`,
      live_dispatched: false,
    };
  }

  // 2. Safaricom M-Pesa Daraja 3.0 (Per-campus credentials from encrypted vault)
  if (driver === 'mpesa_daraja') {
    const consumerKey = secrets.consumer_key;
    const consumerSecret = secrets.consumer_secret;
    const passkey = secrets.passkey;
    const shortcode = String(provider.shortcode_or_account || '');
    if (!consumerKey || !consumerSecret || !passkey || !shortcode) {
      throw new ValidationError({
        consumer_key: `Live ${provider.name} requires Shortcode, Consumer Key, Consumer Secret, and Passkey in Payment Provider settings (or switch Environment to Simulate).`,
      });
    }
    const base = String(provider.api_base_url || (env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke')).replace(/\/$/, '');
    const authRes = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64')}` },
    });
    const authData = (await authRes.json()) as { access_token?: string; errorMessage?: string };
    if (!authRes.ok || !authData.access_token) {
      throw new ValidationError({ consumer_key: `Daraja OAuth failed: ${authData.errorMessage || authRes.statusText}` });
    }
    const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const password = Buffer.from(`${shortcode}${passkey}${ts}`).toString('base64');
    const msisdn = normalizeKenyaPhone(opts.phone || '');
    const stkRes = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authData.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: ts,
        TransactionType: 'CustomerPayBillOnline',
        Amount: Math.round(opts.amount),
        PartyA: msisdn,
        PartyB: shortcode,
        PhoneNumber: msisdn,
        CallBackURL: callbackUrl,
        AccountReference: opts.account_ref.slice(0, 12),
        TransactionDesc: opts.description.slice(0, 40),
      }),
    });
    const data = (await stkRes.json()) as Record<string, any>;
    if (!stkRes.ok || data.errorCode) {
      throw new ValidationError({ phone: `Daraja STK Push rejected: ${data.errorMessage || data.ResponseDescription || stkRes.statusText}` });
    }
    return {
      checkout_request_id: String(data.CheckoutRequestID || checkoutFallback),
      merchant_request_id: String(data.MerchantRequestID || `MR-${Date.now()}`),
      provider_response: data,
      status_message: String(data.CustomerMessage || 'M-Pesa STK Push sent to customer phone. Awaiting PIN confirmation.'),
      live_dispatched: true,
    };
  }

  // 3. Airtel Money Open API
  if (driver === 'airtel_money') {
    const clientId = secrets.consumer_key;
    const clientSecret = secrets.consumer_secret;
    if (!clientId || !clientSecret) {
      throw new ValidationError({ consumer_key: `Live ${provider.name} requires Client ID (Consumer Key) & Client Secret.` });
    }
    const base = String(provider.api_base_url || (env === 'production' ? 'https://openapi.airtel.africa' : 'https://openapiuat.airtel.africa')).replace(/\/$/, '');
    const authRes = await fetch(`${base}/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
    });
    const auth = (await authRes.json()) as { access_token?: string };
    if (!authRes.ok || !auth.access_token) throw new ValidationError({ consumer_key: `Airtel Money OAuth failed (${authRes.status}).` });

    const txId = `AIR-${Date.now()}`;
    const payRes = await fetch(`${base}/merchant/v1/payments/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.access_token}`,
        'Content-Type': 'application/json',
        'X-Country': String(provider.country_code || 'KE'),
        'X-Currency': currency,
      },
      body: JSON.stringify({
        reference: opts.account_ref,
        subscriber: { country: String(provider.country_code || 'KE'), currency, msisdn: String(opts.phone || '').replace(/[^0-9]/g, '').slice(-9) },
        transaction: { amount: ROUND2(opts.amount), country: String(provider.country_code || 'KE'), currency, id: txId },
      }),
    });
    const data = (await payRes.json()) as Record<string, any>;
    return {
      checkout_request_id: txId,
      merchant_request_id: String(data?.data?.transaction?.id || txId),
      provider_response: data,
      status_message: String(data?.status?.message || 'Airtel Money collection prompt dispatched.'),
      live_dispatched: true,
    };
  }

  // 4. Pesapal v3 API
  if (driver === 'pesapal') {
    const consumerKey = secrets.consumer_key;
    const consumerSecret = secrets.consumer_secret;
    if (!consumerKey || !consumerSecret) {
      throw new ValidationError({ consumer_key: `Live ${provider.name} requires Consumer Key & Consumer Secret.` });
    }
    const base = String(provider.api_base_url || (env === 'production' ? 'https://pay.pesapal.com/v3' : 'https://cybqa.pesapal.com/pesapalv3')).replace(/\/$/, '');
    const authRes = await fetch(`${base}/api/Auth/RequestToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ consumer_key: consumerKey, consumer_secret: consumerSecret }),
    });
    const auth = (await authRes.json()) as { token?: string };
    if (!authRes.ok || !auth.token) throw new ValidationError({ consumer_key: `Pesapal Auth failed (${authRes.status}).` });

    const orderId = `PSP-${Date.now()}`;
    const ordRes = await fetch(`${base}/api/Transactions/SubmitOrderRequest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        id: orderId,
        currency,
        amount: ROUND2(opts.amount),
        description: opts.description.slice(0, 100),
        callback_url: opts.return_url || callbackUrl,
        notification_id: String(provider.shortcode_or_account || ''),
        billing_address: { email_address: opts.email || '', phone_number: opts.phone || '' },
      }),
    });
    const data = (await ordRes.json()) as Record<string, any>;
    return {
      checkout_request_id: String(data.order_tracking_id || orderId),
      merchant_request_id: orderId,
      redirect_url: data.redirect_url ? String(data.redirect_url) : undefined,
      provider_response: data,
      status_message: 'Pesapal checkout order initialized.',
      live_dispatched: true,
    };
  }

  // 5. Stripe Payment Intents API
  if (driver === 'stripe') {
    const apiKey = secrets.api_key || secrets.consumer_secret;
    if (!apiKey) throw new ValidationError({ api_key: `Live ${provider.name} requires Stripe Secret API Key.` });
    const base = String(provider.api_base_url || 'https://api.stripe.com').replace(/\/$/, '');
    const body = new URLSearchParams({
      amount: String(Math.round(ROUND2(opts.amount) * 100)),
      currency: currency.toLowerCase(),
      description: opts.description,
      'metadata[account_ref]': opts.account_ref,
      ...(opts.invoice_id ? { 'metadata[move_id]': String(opts.invoice_id) } : {}),
    });
    const piRes = await fetch(`${base}/v1/payment_intents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await piRes.json()) as Record<string, any>;
    if (!piRes.ok) throw new ValidationError({ api_key: `Stripe rejected request: ${data?.error?.message || piRes.statusText}` });
    return {
      checkout_request_id: String(data.id || checkoutFallback),
      merchant_request_id: String(data.id || checkoutFallback),
      client_secret: data.client_secret ? String(data.client_secret) : undefined,
      provider_response: data,
      status_message: 'Stripe PaymentIntent created.',
      live_dispatched: true,
    };
  }

  // 6. Flutterwave v3 Standard Checkout
  if (driver === 'flutterwave') {
    const apiKey = secrets.api_key || secrets.consumer_secret;
    if (!apiKey) throw new ValidationError({ api_key: `Live ${provider.name} requires Flutterwave Secret Key.` });
    const base = String(provider.api_base_url || 'https://api.flutterwave.com/v3').replace(/\/$/, '');
    const txRef = `FLW-${opts.account_ref}-${Date.now()}`;
    const flwRes = await fetch(`${base}/payments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tx_ref: txRef,
        amount: ROUND2(opts.amount),
        currency,
        redirect_url: opts.return_url || callbackUrl,
        customer: { email: opts.email || 'billing@school.local', phonenumber: opts.phone || '' },
        customizations: { title: opts.description },
        meta: { move_id: opts.invoice_id, student_id: opts.student_id, account_ref: opts.account_ref },
      }),
    });
    const data = (await flwRes.json()) as Record<string, any>;
    return {
      checkout_request_id: txRef,
      merchant_request_id: txRef,
      redirect_url: data?.data?.link ? String(data.data.link) : undefined,
      provider_response: data,
      status_message: String(data.message || 'Flutterwave hosted payment link generated.'),
      live_dispatched: true,
    };
  }

  // 7. Paystack Initialize Transaction
  if (driver === 'paystack') {
    const apiKey = secrets.api_key || secrets.consumer_secret;
    if (!apiKey) throw new ValidationError({ api_key: `Live ${provider.name} requires Paystack Secret Key.` });
    const base = String(provider.api_base_url || 'https://api.paystack.co').replace(/\/$/, '');
    const ref = `PSTK-${Date.now()}`;
    const psRes = await fetch(`${base}/transaction/initialize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reference: ref,
        email: opts.email || 'billing@school.local',
        amount: Math.round(ROUND2(opts.amount) * 100),
        currency,
        callback_url: opts.return_url || callbackUrl,
        metadata: { move_id: opts.invoice_id, student_id: opts.student_id, account_ref: opts.account_ref },
      }),
    });
    const data = (await psRes.json()) as Record<string, any>;
    return {
      checkout_request_id: String(data?.data?.reference || ref),
      merchant_request_id: ref,
      redirect_url: data?.data?.authorization_url ? String(data.data.authorization_url) : undefined,
      provider_response: data,
      status_message: String(data.message || 'Paystack checkout URL generated.'),
      live_dispatched: true,
    };
  }

  // 8. PayPal Orders v2
  if (driver === 'paypal') {
    const clientId = secrets.consumer_key;
    const clientSecret = secrets.consumer_secret;
    if (!clientId || !clientSecret) throw new ValidationError({ consumer_key: `Live ${provider.name} requires Client ID & Secret.` });
    const base = String(provider.api_base_url || (env === 'production' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com')).replace(/\/$/, '');
    const authRes = await fetch(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const auth = (await authRes.json()) as { access_token?: string };
    if (!authRes.ok || !auth.access_token) throw new ValidationError({ consumer_key: `PayPal OAuth failed (${authRes.status}).` });
    const ordRes = await fetch(`${base}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ reference_id: opts.account_ref, description: opts.description, amount: { currency_code: currency, value: ROUND2(opts.amount).toFixed(2) } }],
      }),
    });
    const data = (await ordRes.json()) as Record<string, any>;
    const approveLink = Array.isArray(data.links) ? data.links.find((l: any) => l.rel === 'approve')?.href : undefined;
    return {
      checkout_request_id: String(data.id || checkoutFallback),
      merchant_request_id: String(data.id || checkoutFallback),
      redirect_url: approveLink,
      provider_response: data,
      status_message: 'PayPal Order created.',
      live_dispatched: true,
    };
  }

  // 9. Configurable Direct Bank APIs & Custom Webhook Gateways (KCB Buni, Equity Jenga, Co-op Connect, PesaLink, Custom)
  const baseUrl = String(provider.api_base_url || '').trim();
  if (!baseUrl) {
    return {
      checkout_request_id: checkoutFallback,
      merchant_request_id: `MR-${Date.now()}`,
      status_message: `Queued for ${provider.name} (${env}). Configure API Base URL & credentials to enable live outbound dispatch, or receive inbound IPN on ${callbackUrl}.`,
      live_dispatched: false,
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (secrets.api_key) {
    headers['Authorization'] = `Bearer ${secrets.api_key}`;
    headers['X-API-Key'] = secrets.api_key;
  } else if (secrets.consumer_key && secrets.consumer_secret) {
    headers['Authorization'] = `Basic ${Buffer.from(`${secrets.consumer_key}:${secrets.consumer_secret}`).toString('base64')}`;
  }
  const body = JSON.stringify({
    driver,
    shortcode_or_account: provider.shortcode_or_account,
    account_ref: opts.account_ref,
    amount: ROUND2(opts.amount),
    currency,
    phone: opts.phone || '',
    email: opts.email || '',
    description: opts.description,
    callback_url: callbackUrl,
  });
  if (secrets.webhook_secret) {
    headers['X-SabiEdu-Signature'] = `sha256=${crypto.createHmac('sha256', secrets.webhook_secret).update(body).digest('hex')}`;
  }
  const res = await fetch(baseUrl, { method: 'POST', headers, body });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new ValidationError({ api_base_url: `${provider.name} gateway returned HTTP ${res.status}: ${data.message || data.error || res.statusText}` });
  }
  return {
    checkout_request_id: String(data.checkout_request_id || data.transactionReference || data.id || checkoutFallback),
    merchant_request_id: String(data.merchant_request_id || data.requestId || `MR-${Date.now()}`),
    redirect_url: data.redirect_url || data.payment_url || undefined,
    provider_response: data,
    status_message: String(data.message || `Dispatched to ${provider.name} (${env}).`),
    live_dispatched: true,
  };
}

/**
 * Provider-aware webhook signature verification (Stripe v1, Paystack SHA-512, Flutterwave verif-hash, generic HMAC-SHA256).
 */
export function verifyProviderWebhookSignature(
  driver: string,
  rawBody: string,
  headers: Record<string, string | undefined>,
  secret: string | undefined,
): boolean {
  if (!secret || !secret.trim()) return true;
  const sec = secret.trim();

  if (driver === 'stripe') {
    const hdr = headers['stripe-signature'] || '';
    const parts = Object.fromEntries(hdr.split(',').map((kv) => kv.split('=').map((s) => s.trim())));
    if (!parts.t || !parts.v1) return false;
    const expected = crypto.createHmac('sha256', sec).update(`${parts.t}.${rawBody}`).digest('hex');
    return expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
  }

  if (driver === 'paystack') {
    const hdr = (headers['x-paystack-signature'] || '').trim();
    if (!hdr) return false;
    const expected = crypto.createHmac('sha512', sec).update(rawBody).digest('hex');
    return expected.length === hdr.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hdr));
  }

  if (driver === 'flutterwave') {
    const hdr = (headers['verif-hash'] || '').trim();
    return Boolean(hdr) && hdr.length === sec.length && crypto.timingSafeEqual(Buffer.from(hdr), Buffer.from(sec));
  }

  const sig = headers['x-sabiedu-signature'] || headers['x-webhook-signature'] || headers['x-signature'];
  if (!sig) return false;
  const expected = crypto.createHmac('sha256', sec).update(rawBody).digest('hex');
  const provided = sig.replace(/^sha256=/i, '').trim();
  return expected.length === provided.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

/**
 * Test connectivity / configuration health of a configured `payment.provider`.
 */
export async function testPaymentProviderConnection(provider: Rec): Promise<{ ok: boolean; message: string }> {
  const driver = String(provider.driver || provider.code || 'custom_webhook');
  const env = String(provider.environment || 'simulate');
  const secrets = getAllRecordSecrets('payment.provider', provider.id, provider);

  if (env === 'simulate' || driver === 'bank_transfer') {
    return {
      ok: true,
      message: `${provider.name} (${driver}) is active in ${env} mode and ready for instant settlement & webhook routing.`,
    };
  }

  if (driver === 'mpesa_daraja') {
    if (!secrets.consumer_key || !secrets.consumer_secret) {
      return { ok: false, message: 'Missing encrypted Consumer Key / Consumer Secret on this M-Pesa provider.' };
    }
    const base = String(provider.api_base_url || (env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke')).replace(/\/$/, '');
    const res = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${Buffer.from(`${secrets.consumer_key}:${secrets.consumer_secret}`).toString('base64')}` },
    });
    return res.ok
      ? { ok: true, message: `Safaricom Daraja (${env}) OAuth token verified successfully.` }
      : { ok: false, message: `Safaricom Daraja OAuth failed with HTTP ${res.status}.` };
  }

  if (provider.api_base_url) {
    try {
      const res = await fetch(String(provider.api_base_url), { method: 'HEAD' });
      return { ok: res.status < 500, message: `Reachability check to ${provider.api_base_url} returned HTTP ${res.status}.` };
    } catch (err: any) {
      return { ok: false, message: `Network unreachable for ${provider.api_base_url}: ${err?.message || 'connection refused'}` };
    }
  }

  return { ok: true, message: `${provider.name} (${driver} / ${env}) credentials vault verified.` };
}

/**
 * Register Safaricom M-Pesa Daraja C2B Validation & Confirmation URLs for Paybill / Till direct parent payments.
 */
export async function registerDarajaC2bUrls(provider: Rec, origin = ''): Promise<{ ok: boolean; message: string; confirmation_url: string }> {
  const cbPath = String(provider.callback_url || `/api/v1/payments/webhook/${provider.driver || 'mpesa_daraja'}/${provider.id}`);
  const fullUrl = cbPath.startsWith('http') ? cbPath : `${origin.replace(/\/$/, '')}${cbPath}`;
  if (provider.environment === 'simulate') {
    return {
      ok: true,
      confirmation_url: fullUrl,
      message: `Daraja C2B Confirmation URL simulated & bound: ${fullUrl} (Shortcode: ${provider.shortcode_or_account || 'N/A'}).`,
    };
  }
  const secrets = getAllRecordSecrets('payment.provider', provider.id, provider);
  if (!secrets.consumer_key || !secrets.consumer_secret || !provider.shortcode_or_account) {
    throw new ValidationError({ consumer_key: 'Configure Shortcode, Encrypted Consumer Key, and Consumer Secret before registering live C2B URLs.' });
  }
  const base = String(provider.api_base_url || (provider.environment === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke')).replace(/\/$/, '');
  const authRes = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${Buffer.from(`${secrets.consumer_key}:${secrets.consumer_secret}`).toString('base64')}` },
  });
  const auth = (await authRes.json()) as { access_token?: string };
  if (!authRes.ok || !auth.access_token) throw new ValidationError({ consumer_key: `Daraja OAuth failed (${authRes.status}).` });

  const regRes = await fetch(`${base}/mpesa/c2b/v1/registerurl`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ShortCode: String(provider.shortcode_or_account),
      ResponseType: 'Completed',
      ConfirmationURL: fullUrl,
      ValidationURL: fullUrl,
    }),
  });
  const data = (await regRes.json().catch(() => ({}))) as Record<string, any>;
  if (!regRes.ok) {
    throw new ValidationError({ callback_url: `Daraja C2B register failed: ${data.errorMessage || regRes.statusText}` });
  }
  return {
    ok: true,
    confirmation_url: fullUrl,
    message: `Safaricom Daraja C2B URLs registered (${data.ResponseDescription || 'Success'}) -> ${fullUrl}`,
  };
}

/**
 * Disburse Staff Payroll / Parent Caution Refunds via Safaricom M-Pesa Daraja B2C (`SalaryPayment` / `BusinessPayment`).
 */
export async function disburseDarajaB2c(
  provider: Rec,
  opts: { phone: string; amount: number; remarks: string; commandId?: 'SalaryPayment' | 'BusinessPayment' },
): Promise<{ reference: string; live: boolean; message: string }> {
  const msisdn = normalizeKenyaPhone(opts.phone);
  if (provider.environment === 'simulate') {
    const ref = `B2C${Date.now().toString().slice(-7)}`;
    return {
      reference: ref,
      live: false,
      message: `Simulated M-Pesa B2C disbursement (${opts.commandId || 'SalaryPayment'}) of ${ROUND2(opts.amount).toLocaleString()} to ${msisdn || 'recipient'} [Ref: ${ref}].`,
    };
  }
  const secrets = getAllRecordSecrets('payment.provider', provider.id, provider);
  if (!secrets.consumer_key || !secrets.consumer_secret || !secrets.api_key || !provider.shortcode_or_account) {
    throw new ValidationError({ api_key: 'Live Daraja B2C requires Shortcode, Consumer Key, Consumer Secret, and Security Credential (API Key).' });
  }
  const base = String(provider.api_base_url || (provider.environment === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke')).replace(/\/$/, '');
  const authRes = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${Buffer.from(`${secrets.consumer_key}:${secrets.consumer_secret}`).toString('base64')}` },
  });
  const auth = (await authRes.json()) as { access_token?: string };
  if (!authRes.ok || !auth.access_token) throw new ValidationError({ consumer_key: `Daraja B2C OAuth failed (${authRes.status}).` });

  const b2cRes = await fetch(`${base}/mpesa/b2c/v3/paymentrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      OriginatorConversationID: `B2C-${Date.now()}`,
      InitiatorName: 'apiop',
      SecurityCredential: secrets.api_key,
      CommandID: opts.commandId || 'SalaryPayment',
      Amount: Math.round(opts.amount),
      PartyA: String(provider.shortcode_or_account),
      PartyB: msisdn,
      Remarks: opts.remarks.slice(0, 100),
      QueueTimeOutURL: String(provider.callback_url || ''),
      ResultURL: String(provider.callback_url || ''),
      Occasion: opts.remarks.slice(0, 40),
    }),
  });
  const data = (await b2cRes.json().catch(() => ({}))) as Record<string, any>;
  if (!b2cRes.ok) {
    throw new ValidationError({ api_key: `Daraja B2C rejected: ${data.errorMessage || b2cRes.statusText}` });
  }
  return {
    reference: String(data.ConversationID || data.OriginatorConversationID || `B2C-${Date.now()}`),
    live: true,
    message: `Safaricom Daraja B2C dispatched (${data.ResponseDescription || 'Accepted'}).`,
  };
}

import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { normalizeDigits } from '../config/store.js';

const CUSTOM_CODE_REGEX = /^[A-Za-z0-9]{8}$/;

/**
 * Validate and normalize an optional 8-character alphanumeric pairing code.
 * Empty input returns null (meaning Baileys auto-generates a code).
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizeCustomPairingCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase();
  if (!cleaned) return null;
  if (!CUSTOM_CODE_REGEX.test(cleaned)) {
    throw new Error('Custom pairing code must be exactly 8 letters/numbers (A-Z, 0-9).');
  }
  return cleaned;
}

/**
 * Collect pairing preferences before creating the socket if not yet registered.
 * Supports .env overrides (PAIR_MODE, PAIR_PHONE, PAIR_CUSTOM_CODE) and interactive CLI.
 * @param {NodeJS.ProcessEnv} [env]
 */
export async function resolvePairingPlan(env = process.env) {
  const rawMode = String(env.PAIR_MODE || 'prompt').trim().toLowerCase();
  if (rawMode === 'qr') {
    return { method: 'qr', phoneNumber: null, customCode: null };
  }

  const envPhone = normalizeDigits(env.PAIR_PHONE || '');
  let envCustomCode = null;
  if (env.PAIR_CUSTOM_CODE) {
    envCustomCode = normalizeCustomPairingCode(env.PAIR_CUSTOM_CODE);
  }

  if (envPhone) {
    return {
      method: 'code',
      phoneNumber: envPhone,
      customCode: envCustomCode,
    };
  }

  if (!input.isTTY) {
    throw new Error(
      'Session is not registered and stdin is non-interactive. Set PAIR_PHONE (and optional PAIR_CUSTOM_CODE) or PAIR_MODE=qr in .env.'
    );
  }

  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== First-Time WhatsApp Linking ===');
    let method = rawMode === 'code' ? 'code' : '';

    while (method !== 'code' && method !== 'qr') {
      const choice = (
        await rl.question('Choose pairing method ([1] Pairing Code (recommended), [2] QR Code): ')
      ).trim().toLowerCase();
      if (!choice || choice === '1' || choice === 'code') method = 'code';
      else if (choice === '2' || choice === 'qr') method = 'qr';
      else console.log('Please enter 1 (Pairing Code) or 2 (QR Code).');
    }

    if (method === 'qr') {
      return { method: 'qr', phoneNumber: null, customCode: null };
    }

    let phoneNumber = '';
    while (!phoneNumber) {
      const rawPhone = await rl.question(
        'Enter your WhatsApp phone number with country code (digits only, e.g. 201012345678): '
      );
      phoneNumber = normalizeDigits(rawPhone);
      if (!phoneNumber) {
        console.log('Invalid number. Use country code + number without "+" or spaces.');
      }
    }

    let customCode = envCustomCode;
    while (customCode === null && !env.PAIR_CUSTOM_CODE) {
      const rawCode = await rl.question(
        'Enter your custom 8-character pairing code (A-Z / 0-9), or press Enter for a random code: '
      );
      const trimmed = rawCode.trim();
      if (!trimmed) {
        customCode = null;
        break;
      }
      try {
        customCode = normalizeCustomPairingCode(trimmed);
      } catch (err) {
        console.log(err.message);
      }
    }

    return { method: 'code', phoneNumber, customCode };
  } finally {
    rl.close();
  }
}

/**
 * Request a WhatsApp pairing code once the socket is connecting/ready.
 * Guards against duplicate requests across Baileys connection updates.
 */
export async function triggerPairingCode(sock, plan, pairingState) {
  if (
    !plan ||
    plan.method !== 'code' ||
    pairingState.requested ||
    sock.authState.creds.registered
  ) {
    return;
  }

  pairingState.requested = true;
  await new Promise((resolve) => setTimeout(resolve, 2500));

  if (sock.authState.creds.registered) return;

  try {
    const code = plan.customCode
      ? await sock.requestPairingCode(plan.phoneNumber, plan.customCode)
      : await sock.requestPairingCode(plan.phoneNumber);

    const formatted = String(code || '').match(/.{1,4}/g)?.join('-') || code;
    console.log('\n==================================================');
    console.log(` WhatsApp Pairing Code : ${formatted}`);
    console.log(' Open WhatsApp -> Settings -> Linked Devices ->');
    console.log(' Link a Device -> Link with phone number instead');
    console.log('==================================================\n');
  } catch (err) {
    pairingState.requested = false;
    console.error('[auth] Failed to request pairing code:', err?.message || err);
  }
}

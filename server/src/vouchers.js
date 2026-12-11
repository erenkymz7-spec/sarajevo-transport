// DEMO top-up codes, standing in for the codes a shop would print on a
// receipt ("10 KM"). Each code can be redeemed once. No real money is
// involved: codes are created on request by the demo "shop".
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Amounts (KM) a shop can sell. */
export const VOUCHER_AMOUNTS = [5, 10, 20, 50];

// No 0/O, 1/I/L: codes are typed in by hand.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** "KS-ABCD-EFGH": upper case, spaces and missing dashes allowed when typed. */
export function normalizeCode(input) {
  const raw = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = raw.startsWith('KS') ? raw.slice(2) : raw;
  if (body.length !== 8) return null;
  return `KS-${body.slice(0, 4)}-${body.slice(4)}`;
}

/**
 * @param {{ file?: string, now?: () => number }} [opts]
 *   file: JSON file that keeps the codes across restarts (optional)
 */
export function createVoucherStore({ file, now = Date.now } = {}) {
  /** @type {Map<string, { code: string, amount: number, createdAt: number, redeemedAt: number | null }>} */
  const codes = new Map();
  if (file && existsSync(file)) {
    for (const v of JSON.parse(readFileSync(file, 'utf8'))) codes.set(v.code, v);
  }
  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...codes.values()], null, 1));
  };

  const fresh = () => {
    for (;;) {
      let body = '';
      for (let i = 0; i < 8; i++) body += ALPHABET[randomInt(ALPHABET.length)];
      const code = normalizeCode(body);
      if (!codes.has(code)) return code;
    }
  };

  return {
    /** Sell a code worth `amount` KM. */
    create(amount) {
      if (!VOUCHER_AMOUNTS.includes(amount)) return { error: 'invalid_amount' };
      const v = { code: fresh(), amount, createdAt: now(), redeemedAt: null };
      codes.set(v.code, v);
      save();
      return { code: v.code, amount };
    },
    /** Use a code once; returns its amount. */
    redeem(input) {
      const code = normalizeCode(input);
      const v = code && codes.get(code);
      if (!v) return { error: 'not_found' };
      if (v.redeemedAt) return { error: 'already_used' };
      v.redeemedAt = now();
      save();
      return { code: v.code, amount: v.amount };
    },
  };
}

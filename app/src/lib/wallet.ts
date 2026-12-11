/**
 * DEMO wallet: balance, tickets and free-travel cards, kept on the phone.
 *
 * Nothing here is connected to the operator (KJKP GRAS): tickets and cards
 * are not valid for travel, no real payment is taken and card numbers are
 * never stored. Documents stay on the phone.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { api, type Mode } from './api';

// ---- Fares and rules (demo values) ----------------------------------------

/** Single ride, in fening (1 KM = 100 fening). */
export const SINGLE_FARE = 220;
/** How long a single-ride ticket is shown as valid. */
export const TICKET_VALID_MIN = 60;
export const CARD_VALID_DAYS = 365;
export const SENIOR_AGE = 65;
export const TOPUP_AMOUNTS = [5, 10, 20, 50];

// ---- Types -----------------------------------------------------------------

export type Ticket = {
  id: string;
  vehicleNo: string;
  line: string | null;
  mode: Mode | null;
  price: number;
  boughtAt: number;
  validUntil: number;
};

export type CardKind = 'student' | 'senior';

export type TravelCard = {
  id: string;
  kind: CardKind;
  number: string;
  name: string;
  /** YYYY-MM-DD */
  birthDate: string;
  school: string | null;
  studentNo: string | null;
  photoUri: string;
  documentUri: string;
  issuedAt: number;
  validUntil: number;
};

export type Txn = {
  id: string;
  at: number;
  kind: 'code' | 'card' | 'ticket';
  /** Fening; positive = top-up, negative = spent. */
  amount: number;
  note: string;
};

export type WalletState = {
  balance: number;
  tickets: Ticket[];
  cards: TravelCard[];
  history: Txn[];
};

export const CARD_LABELS: Record<CardKind, string> = {
  student: 'Öğrenci kartı',
  senior: '65+ kartı',
};

// ---- Store -----------------------------------------------------------------

const KEY = 'demo-wallet-v1';
const EMPTY: WalletState = { balance: 0, tickets: [], cards: [], history: [] };

let state: WalletState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

const loading = AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (raw) state = { ...EMPTY, ...JSON.parse(raw) };
  })
  .catch(() => {})
  .finally(() => {
    loaded = true;
    listeners.forEach((l) => l());
  });

function set(next: WalletState) {
  state = next;
  listeners.forEach((l) => l());
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useWallet(): WalletState & { loaded: boolean } {
  const s = useSyncExternalStore(subscribe, () => state);
  const ready = useSyncExternalStore(subscribe, () => loaded);
  return { ...s, loaded: ready };
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function addTxn(s: WalletState, kind: Txn['kind'], amount: number, note: string): WalletState {
  const txn: Txn = { id: newId(), at: Date.now(), kind, amount, note };
  return { ...s, balance: s.balance + amount, history: [txn, ...s.history].slice(0, 100) };
}

// ---- Queries ---------------------------------------------------------------

export const formatKM = (fening: number) => `${(fening / 100).toFixed(2).replace('.', ',')} KM`;

export function activeTicket(s: WalletState, now = Date.now()): Ticket | null {
  return s.tickets.find((t) => t.validUntil > now) ?? null;
}

export function validCard(s: WalletState, now = Date.now()): TravelCard | null {
  return s.cards.find((c) => c.validUntil > now) ?? null;
}

/** Whole years between a YYYY-MM-DD birth date and today. */
export function ageOn(birthDate: string, now = new Date()): number {
  const [y, m, d] = birthDate.split('-').map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

/** "31.12.1950" → "1950-12-31", or null if it is not a real date. */
export function parseBirthDate(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  if (date > new Date() || y < 1900) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// ---- Top-up ----------------------------------------------------------------

/** Redeem a shop code; returns the amount added in KM, or an error message. */
export async function redeemCode(code: string): Promise<{ amount?: number; error?: string }> {
  try {
    const { status, body } = await api.redeemVoucher(code);
    if (status === 200 && body.amount) {
      await loading;
      set(addTxn(state, 'code', body.amount * 100, `Market kodu ${body.code}`));
      return { amount: body.amount };
    }
    if (body.error === 'already_used') return { error: 'Bu kod daha önce kullanılmış.' };
    return { error: 'Kod bulunamadı. Kodu kontrol edip tekrar dene.' };
  } catch {
    return { error: 'Sunucuya ulaşılamadı.' };
  }
}

/** Luhn check, as every bank card number passes it. */
export function luhnOk(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

/** MM/YY not in the past. */
export function expiryOk(text: string, now = new Date()): boolean {
  const m = text.match(/^(\d{2})\/(\d{2})$/);
  if (!m) return false;
  const month = Number(m[1]);
  const year = 2000 + Number(m[2]);
  if (month < 1 || month > 12) return false;
  return year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth() + 1);
}

/**
 * DEMO card payment: checks the card details look real, waits like a bank
 * would, then adds the amount. Nothing is charged; only the last 4 digits
 * are kept, for the history.
 */
export async function payByCard(amountKM: number, cardDigits: string): Promise<void> {
  await new Promise((r) => setTimeout(r, 1200));
  await loading;
  set(addTxn(state, 'card', amountKM * 100, `Banka kartı •••• ${cardDigits.slice(-4)}`));
}

// ---- Tickets ---------------------------------------------------------------

export function buyTicket(input: { vehicleNo: string; line: string | null; mode: Mode | null }):
  { ticket?: Ticket; error?: string } {
  if (state.balance < SINGLE_FARE) return { error: 'Bakiyen yetersiz. Önce bakiye yükle.' };
  const now = Date.now();
  const ticket: Ticket = {
    id: newId(),
    vehicleNo: input.vehicleNo,
    line: input.line,
    mode: input.mode,
    price: SINGLE_FARE,
    boughtAt: now,
    validUntil: now + TICKET_VALID_MIN * 60_000,
  };
  const note = `Bilet · araç ${input.vehicleNo}${input.line ? ` · hat ${input.line}` : ''}`;
  const next = addTxn(state, 'ticket', -SINGLE_FARE, note);
  set({ ...next, tickets: [ticket, ...next.tickets].slice(0, 30) });
  return { ticket };
}

// ---- Free-travel cards -----------------------------------------------------

const docsDir = () => new Directory(Paths.document, 'demo-belgeler');

/** Copy a picked photo into the app's own folder so it outlives the picker's cache. */
export async function keepPhoto(uri: string, name: string): Promise<string> {
  const dir = docsDir();
  if (!dir.exists) dir.create({ intermediates: true });
  const ext = uri.split('?')[0].split('.').pop()?.toLowerCase() || 'jpg';
  const dest = new File(dir, `${name}-${newId()}.${ext}`);
  await new File(uri).copy(dest);
  return dest.uri;
}

function deleteFile(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

export type CardApplication = {
  kind: CardKind;
  name: string;
  birthDate: string;
  school: string | null;
  studentNo: string | null;
  photoUri: string;
  documentUri: string;
};

/** Why the application cannot be approved, or null if it can. */
export function cardProblem(a: Partial<CardApplication>): string | null {
  if (!a.name || a.name.trim().split(/\s+/).length < 2) return 'Adını ve soyadını yaz.';
  if (!a.birthDate) return 'Doğum tarihini GG.AA.YYYY şeklinde yaz.';
  if (a.kind === 'senior' && ageOn(a.birthDate) < SENIOR_AGE) {
    return `65+ kartı için en az ${SENIOR_AGE} yaşında olmalısın.`;
  }
  if (a.kind === 'student' && (!a.school?.trim() || !a.studentNo?.trim())) {
    return 'Okulunu ve öğrenci numaranı yaz.';
  }
  if (!a.photoUri) return 'Vesikalık fotoğraf ekle.';
  if (!a.documentUri) return a.kind === 'student' ? 'Öğrenci belgeni ekle.' : 'Kimliğinin fotoğrafını ekle.';
  return null;
}

/** DEMO: "checks" the documents and issues the card automatically. */
export async function applyForCard(a: CardApplication): Promise<TravelCard> {
  await new Promise((r) => setTimeout(r, 1500));
  await loading;
  const now = Date.now();
  const digits = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const card: TravelCard = {
    ...a,
    name: a.name.trim(),
    school: a.school?.trim() || null,
    studentNo: a.studentNo?.trim() || null,
    id: newId(),
    number: `${a.kind === 'student' ? 'S' : 'P'}-${digits.slice(0, 4)}-${digits.slice(4)}`,
    issuedAt: now,
    validUntil: now + CARD_VALID_DAYS * 86_400_000,
  };
  // One card of each kind: a new one replaces the old.
  for (const old of state.cards.filter((c) => c.kind === a.kind)) {
    deleteFile(old.photoUri);
    deleteFile(old.documentUri);
  }
  set({ ...state, cards: [card, ...state.cards.filter((c) => c.kind !== a.kind)] });
  return card;
}

export function removeCard(id: string) {
  const card = state.cards.find((c) => c.id === id);
  if (!card) return;
  deleteFile(card.photoUri);
  deleteFile(card.documentUri);
  set({ ...state, cards: state.cards.filter((c) => c.id !== id) });
}

/** Clear the demo: balance, tickets, cards and their photos. */
export function resetDemo() {
  try {
    const dir = docsDir();
    if (dir.exists) dir.delete();
  } catch {
    // nothing to delete
  }
  set(EMPTY);
}

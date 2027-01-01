// The assistant pass: a small wallet fee for a number of answers within a
// number of hours. The price, the answers and the hours always come from the
// server; nothing here has a default for them.
//
// Rules this encodes:
//   - No message is sent without a running pass unless the customer agreed to
//     exactly the terms on the screen. Each new pass is agreed to again.
//   - A message that has to wait is held, never lost, and is sent by itself
//     only when the customer taps Agree.
//   - A server without passes (a plain 404) works as before: nothing is shown.
//   - When the pass cannot be checked, the screen says so and never guesses.

import { naira } from './format';
import type { TranslationKey, Translate } from '../i18n/translations';

export interface PassTerms {
  price: number;
  answersPerPass: number;
  hours: number;
}

export interface PassInfo extends PassTerms {
  active: boolean;
  answersLeft: number;
  /** Server time in ms, or null without a running pass. */
  expiresAt: number | null;
  balanceEnough: boolean;
  /** Wallet money and cashback that may pay; plan credit is already left out. */
  usableBalance: number;
}

/** What GET /agent/pass gave; `serverNow` corrects a wrong clock on the phone. */
export interface PassAnswer {
  info: PassInfo;
  serverNow?: number;
}

export interface HeldMessage {
  text: string;
  photo?: string;
}

export interface PassState {
  phase: 'unknown' | 'ready' | 'failed';
  /** null (once ready): this server asks for no pass. */
  info: PassInfo | null;
  /** Server time minus phone time, in ms. */
  clockOffset: number;
  /** The terms the customer agreed to for the next pass. */
  accepted?: PassTerms;
  /** A message waiting for the pass. */
  held?: HeldMessage;
  /** The server refused the last message because the terms were not agreed to. */
  refused?: boolean;
  /** Why the pass could not be checked (English, shown translated). */
  error?: string;
}

export type PassGate = 'open' | 'checking' | 'failed' | 'agree' | 'low_balance';

export const PASS_LOW_BALANCE = 'AI_PASS_LOW_BALANCE';
export const PASS_NOT_ACCEPTED = 'AI_PASS_NOT_ACCEPTED';
export const PASS_BUSY = 'AI_PASS_BUSY';
/** Equals `pass.busy` in translations.ts, so it is shown in the chosen language. */
export const PASS_BUSY_TEXT = 'Please wait for your last answer, then ask again.';

export const initialPass = (): PassState => ({ phase: 'unknown', info: null, clockOffset: 0 });

const amount = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min;

/** The server's answer, or null when any figure is missing: a price is never guessed. */
export function parsePass(data: unknown): PassInfo | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const { price, answersPerPass, hours, usableBalance } = d;
  if (!amount(price, 0) || !amount(answersPerPass, 1) || !amount(hours, 0) || !amount(usableBalance, 0)) return null;
  if (typeof d.balanceEnough !== 'boolean') return null;
  const terms = { price, answersPerPass, hours, usableBalance, balanceEnough: d.balanceEnough };
  if (d.status === 'none') return { ...terms, active: false, answersLeft: 0, expiresAt: null };
  const expiresAt = Date.parse(String(d.expiresAt));
  if (d.status !== 'active' || !amount(d.answersLeft, 0) || Number.isNaN(expiresAt)) return null;
  return { ...terms, active: true, answersLeft: d.answersLeft, expiresAt };
}

export const termsOf = (t: PassTerms): PassTerms => ({ price: t.price, answersPerPass: t.answersPerPass, hours: t.hours });

export function sameTerms(a: PassTerms | undefined | null, b: PassTerms | undefined | null): boolean {
  return !!a && !!b && a.price === b.price && a.answersPerPass === b.answersPerPass && a.hours === b.hours;
}

export function passRunning(p: PassState, now: number): boolean {
  const i = p.info;
  return !!i && i.active && i.answersLeft > 0 && i.expiresAt !== null && i.expiresAt > now + p.clockOffset;
}

/** May a message be sent now, and if not, what does the customer need to see? */
export function passGate(p: PassState, now: number): PassGate {
  if (p.phase === 'unknown') return 'checking';
  if (p.phase === 'failed') return 'failed';
  if (!p.info || passRunning(p, now)) return 'open';
  if (!p.info.balanceEnough) return 'low_balance';
  return sameTerms(p.accepted, p.info) ? 'open' : 'agree';
}

export function passLoaded(p: PassState, answer: PassAnswer | null, now: number): PassState {
  const clockOffset = answer?.serverNow === undefined ? 0 : answer.serverNow - now;
  const next: PassState = { ...p, phase: 'ready', info: answer?.info ?? null, clockOffset, error: undefined };
  // Agreement is for one pass: once it runs, the next one is asked for again.
  if (!next.info || passRunning(next, now)) return { ...next, accepted: undefined, refused: undefined };
  return next;
}

/** A running pass we already know about keeps working; anything else must be checked again. */
export function passCheckFailed(p: PassState, error: string, now: number): PassState {
  if (p.phase === 'ready' && passRunning(p, now)) return p;
  return { ...p, phase: 'failed', info: null, accepted: undefined, error };
}

/** The server refused a message before answering it. Nothing was charged; the message is kept. */
export function passRefused(p: PassState, code: string, held: HeldMessage): PassState {
  const next: PassState = { ...p, accepted: undefined, held, refused: code === PASS_NOT_ACCEPTED };
  return code === PASS_LOW_BALANCE && p.info
    ? { ...next, phase: 'ready', info: { ...p.info, active: false, answersLeft: 0, expiresAt: null, balanceEnough: false } }
    : { ...next, phase: 'unknown' };
}

// ── words ─────────────────────────────────────────────────────────────────

const counted = (t: Translate, one: TranslationKey, many: TranslationKey, count: number) => t(count === 1 ? one : many, { count });

/** The notice, one point a line, with every figure from the server. */
export function passNoticeLines(info: PassInfo, t: Translate): string[] {
  return [
    t('pass.offer', {
      price: naira(info.price),
      answers: counted(t, 'pass.answer', 'pass.answers', info.answersPerPass),
      hours: counted(t, 'pass.hour', 'pass.hours', info.hours),
    }),
    t('pass.wallet'),
    t('pass.when'),
    t('pass.noRefund'),
  ];
}

export const passLowText = (info: PassInfo, t: Translate): string =>
  t('pass.lowBody', { price: naira(info.price), amount: naira(info.usableBalance) });

/** "7 answers left · 23 h 10 min left", what the next answer will cost, or nothing. */
export function passStatusText(p: PassState, now: number, t: Translate): string | null {
  const i = p.info;
  if (!i) return null;
  if (!passRunning(p, now)) return passGate(p, now) === 'open' ? t('pass.starts', { price: naira(i.price) }) : null;
  const total = Math.max(1, Math.ceil((i.expiresAt! - now - p.clockOffset) / 60_000));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const time = hours ? t('pass.timeHours', { hours, minutes }) : t('pass.timeMinutes', { minutes });
  return `${counted(t, 'pass.answerLeft', 'pass.answersLeft', i.answersLeft)} · ${time}`;
}

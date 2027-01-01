// The wallet pass: the notice, the states, the refusals, no internet and double taps.

import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { AssistantController } from '../src/logic/controller';
import { AgentApiError, createAgentClient, type AgentClient } from '../src/logic/client';
import {
  PASS_BUSY_TEXT, initialPass, parsePass, passGate, passLoaded, passLowText, passNoticeLines, passStatusText,
  type PassAnswer, type PassInfo, type PassTerms,
} from '../src/logic/pass';
import { TRANSLATIONS, UI_LANGUAGES, translator } from '../src/i18n/translations';
import { NOW, ev, resetSeq } from './fixtures';

const TERMS: PassTerms = { price: 275, answersPerPass: 6, hours: 36 };
const none = (over: Partial<PassInfo> = {}): PassInfo => ({ ...TERMS, active: false, answersLeft: 0, expiresAt: null, balanceEnough: true, usableBalance: 1000, ...over });
const active = (answersLeft = 5, over: Partial<PassInfo> = {}): PassInfo => none({ active: true, answersLeft, expiresAt: NOW + 24 * 3_600_000, ...over });
const en = translator('en');

/** A small stand-in server: what GET /pass says next, and how chat answers. */
class Server {
  chats: { text: string; photo?: string; accepted?: PassTerms }[] = [];
  checks = 0;
  info: PassInfo | null | AgentApiError = none();
  chatErrors: AgentApiError[] = [];
  /** Runs when an answer finishes, e.g. to start the pass. */
  onAnswer = () => {};
  reply = true;
  async pass(): Promise<PassAnswer | null> {
    this.checks += 1;
    if (this.info instanceof AgentApiError) throw this.info;
    return this.info && { info: this.info };
  }
  async chat(text: string, _s?: string, photo?: string, _l?: string, accepted?: PassTerms) {
    this.chats.push({ text, ...(photo ? { photo } : {}), ...(accepted ? { accepted } : {}) });
    const err = this.chatErrors.shift();
    if (err) throw err;
    return { runId: `run_${this.chats.length}`, sessionId: null };
  }
  async events() {
    this.onAnswer();
    return { finished: true, events: this.reply ? [ev({ type: 'reply', text: 'Here you go' })] : [ev({ type: 'error', code: 'model_unavailable', message: 'failed' } as any)] };
  }
}

function setup(info: Server['info'] = none()) {
  const server = new Server();
  server.info = info;
  let now = NOW;
  const c = new AssistantController({ client: server as unknown as AgentClient, sleep: async () => {}, now: () => now });
  const gate = () => passGate(c.getState().pass, now);
  return { server, c, gate, advance: (ms: number) => (now += ms) };
}
const offline = () => new AgentApiError('network', 'You seem to be offline. Check your connection and try again.');
const refusal = (code: string) => new AgentApiError('bad_request', 'server words', 409, code);

beforeEach(resetSeq);

describe('the notice', () => {
  test('says the fee, the answers and the hours from the server, what can pay, and the rules', () => {
    const text = passNoticeLines(none(), en).join('\n');
    assert.match(text, /₦275 for up to 6 answers within 36 hours\./);
    assert.match(text, /Paid from your Behtafood wallet/);
    assert.match(text, /Wallet money and cashback can pay\. Plan credit cannot\./);
    assert.match(text, /A failed answer costs nothing\./);
    assert.match(text, /No refund to a card\./);
  });

  test('one answer and one hour are said in the singular', () => {
    assert.match(passNoticeLines(none({ answersPerPass: 1, hours: 1 }), en)[0]!, /up to 1 answer within 1 hour\./);
  });

  test('no figure is written into the words, in any language', () => {
    for (const lang of UI_LANGUAGES) {
      for (const [key, words] of Object.entries(TRANSLATIONS[lang])) if (key.startsWith('pass.')) assert.doesNotMatch(words!, /\d/, `${lang} ${key}`);
      const text = passNoticeLines(none(), translator(lang)).join(' ');
      for (const figure of ['₦275', '6', '36']) assert.ok(text.includes(figure), `${lang} leaves out ${figure}`);
      assert.doesNotMatch(text, /[{}]/, lang);
    }
  });

  test('a missing or broken figure is never guessed', () => {
    const good = { status: 'none', answersLeft: 0, expiresAt: null, ...TERMS, balanceEnough: true, usableBalance: 10, notice: 'x' };
    assert.deepEqual(parsePass(good), none({ usableBalance: 10 }));
    for (const bad of [null, {}, { ...good, price: undefined }, { ...good, hours: '24' }, { ...good, answersPerPass: 0 }, { ...good, status: 'x' }, { ...good, status: 'active' }, { ...good, balanceEnough: undefined }]) {
      assert.equal(parsePass(bad), null, JSON.stringify(bad));
    }
  });
});

describe('the pass states', () => {
  const at = (info: PassInfo | null, now = NOW) => passLoaded(initialPass(), info && { info }, now);

  test('answers left and time left, and nothing without a pass', () => {
    const p = at(active(5, { expiresAt: NOW + (23 * 60 + 10) * 60_000 }));
    assert.equal(passStatusText(p, NOW, en), '5 answers left · 23 h 10 min left');
    assert.equal(passStatusText(at(active(1, { expiresAt: NOW + 90_000 })), NOW, en), '1 answer left · 2 min left');
    assert.equal(passStatusText(at(none()), NOW, en), null);
    assert.equal(passStatusText(at(null), NOW, en), null);
  });

  test('a pass ends with its last answer or its last minute', () => {
    assert.equal(passGate(at(active(1)), NOW), 'open');
    assert.equal(passGate(at(active(0)), NOW), 'agree');
    assert.equal(passGate(at(active(5)), NOW + 25 * 3_600_000), 'agree');
  });

  test('a phone clock that is a day wrong does not end the pass', () => {
    const phone = NOW + 30 * 3_600_000;
    const p = passLoaded(initialPass(), { info: active(5), serverNow: NOW }, phone);
    assert.equal(passGate(p, phone), 'open');
    assert.match(passStatusText(p, phone, en)!, /24 h 0 min left/);
  });

  test('a server without passes works as before', async () => {
    const { server, c, gate } = setup(null);
    await c.send('rice');
    assert.equal(gate(), 'open');
    assert.deepEqual(server.chats, [{ text: 'rice' }]);
  });
});

describe('agreeing', () => {
  test('nothing is sent before the customer agrees; then the waiting message goes with the exact terms', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    assert.equal(gate(), 'agree');
    await c.send('rice');
    assert.deepEqual(server.chats, []);
    assert.deepEqual(c.getState().turns, []);
    assert.deepEqual(c.getState().pass.held, { text: 'rice' });
    server.onAnswer = () => (server.info = active(5));
    await c.acceptPass(TERMS);
    assert.deepEqual(server.chats, [{ text: 'rice', accepted: TERMS }]);
    assert.equal(c.getState().pass.info?.answersLeft, 5);
    // Under the running pass no terms are sent.
    await c.send('and chicken');
    assert.deepEqual(server.chats[1], { text: 'and chicken' });
  });

  test('two quick taps on Agree send one message; other terms are not accepted', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.send('rice');
    await c.acceptPass({ ...TERMS, price: 1 });
    assert.equal(gate(), 'agree');
    await Promise.all([c.acceptPass(TERMS), c.acceptPass(TERMS)]);
    assert.equal(server.chats.length, 1);
  });

  test('two quick taps on Send send one message', async () => {
    const { server, c } = setup(active());
    await Promise.all([c.send('rice'), c.send('rice')]);
    assert.equal(server.chats.length, 1);
  });

  test('a failed answer keeps the agreement and says what the next one costs', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.reply = false;
    await c.send('rice');
    assert.equal(gate(), 'open');
    assert.equal(passStatusText(c.getState().pass, NOW, en), 'You pay ₦275 when your first answer arrives.');
  });

  test('each new pass is agreed to again', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.onAnswer = () => (server.info = active(1));
    await c.send('one');
    server.onAnswer = () => (server.info = none());
    await c.send('two');
    assert.equal(gate(), 'agree');
    await c.send('three');
    assert.equal(server.chats.length, 2);
  });

  test('one agreement never buys two passes of a single answer', async () => {
    const one = { ...TERMS, answersPerPass: 1 };
    const { server, c, gate } = setup(none({ answersPerPass: 1 }));
    await c.refreshPass();
    await c.acceptPass(one);
    await c.send('one'); // bought and used up at once: the server says "none" again
    assert.equal(gate(), 'agree');
    await c.send('two');
    assert.equal(server.chats.length, 1);
  });

  test('a new price on the next check needs a new agreement', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.info = none({ price: 400 });
    await c.refreshPass();
    assert.equal(gate(), 'agree');
  });

  test('signing out forgets the pass, the agreement and the waiting message', async () => {
    const { c, gate } = setup();
    await c.refreshPass();
    await c.send('rice');
    c.resetPass();
    assert.equal(gate(), 'checking');
    assert.equal(c.getState().pass.held, undefined);
  });
});

describe('refusals from the server', () => {
  test('AI_PASS_LOW_BALANCE: the message waits, and is sent after funding and agreeing', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.chatErrors = [refusal('AI_PASS_LOW_BALANCE')];
    server.info = none({ balanceEnough: false, usableBalance: 100 });
    await c.send('rice');
    assert.equal(gate(), 'low_balance');
    assert.deepEqual(c.getState().turns, [], 'no failed message is left in the chat');
    assert.match(passLowText(c.getState().pass.info!, en), /costs ₦275 and you have ₦100 .*Plan credit cannot pay/);
    server.info = none();
    await c.refreshPass(); // the assistant was opened again after funding
    assert.equal(gate(), 'agree');
    await c.acceptPass(TERMS);
    assert.deepEqual(server.chats.at(-1), { text: 'rice', accepted: TERMS });
  });

  test('AI_PASS_NOT_ACCEPTED: the new fee is shown and must be agreed to', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.chatErrors = [refusal('AI_PASS_NOT_ACCEPTED')];
    server.info = none({ price: 400 });
    await c.send('rice');
    assert.equal(gate(), 'agree');
    assert.equal(c.getState().pass.refused, true);
    await c.acceptPass({ ...TERMS, price: 400 });
    assert.deepEqual(server.chats.at(-1), { text: 'rice', accepted: { ...TERMS, price: 400 } });
    assert.equal(c.getState().pass.refused, undefined);
  });

  test('AI_PASS_BUSY: the customer is told to wait, in the chosen language', async () => {
    const { server, c } = setup(active(1));
    server.chatErrors = [refusal('AI_PASS_BUSY')];
    await c.send('rice');
    assert.equal(c.getState().turns[0]!.error?.message, PASS_BUSY_TEXT);
    assert.equal(TRANSLATIONS.en['pass.busy'], PASS_BUSY_TEXT);
    assert.equal(c.getState().busy, false);
  });
});

describe('no internet', () => {
  test('the pass cannot be checked: nothing is sent, the message waits, Try again brings it back', async () => {
    const { server, c, gate } = setup(offline());
    await c.send('rice');
    assert.equal(gate(), 'failed');
    assert.match(c.getState().pass.error!, /offline/);
    assert.equal(server.chats.length, 0);
    server.info = active();
    await c.refreshPass();
    assert.equal(gate(), 'open');
    assert.deepEqual(c.takeHeld(), { text: 'rice' });
    assert.equal(c.takeHeld(), undefined);
  });

  test('a running pass we know about keeps working', async () => {
    const { server, c, gate } = setup(active());
    await c.refreshPass();
    server.info = offline();
    await c.refreshPass();
    assert.equal(gate(), 'open');
  });

  test('an agreement is dropped when we cannot see whether it was used', async () => {
    const { server, c, gate } = setup();
    await c.refreshPass();
    await c.acceptPass(TERMS);
    server.onAnswer = () => (server.info = offline());
    await c.send('rice');
    assert.equal(gate(), 'failed');
    assert.equal(c.getState().pass.accepted, undefined);
  });

  test('only the newest check counts', async () => {
    const { c, server } = setup();
    const waiting: ((a: PassAnswer) => void)[] = [];
    server.pass = () => new Promise((r) => waiting.push(r));
    const first = c.refreshPass();
    const second = c.refreshPass();
    waiting[1]!({ info: active(3) });
    waiting[0]!({ info: none() });
    await Promise.all([first, second]);
    assert.equal(c.getState().pass.info?.answersLeft, 3);
  });
});

describe('the client', () => {
  const client = (status: number, body: unknown, seen: any[] = []) =>
    createAgentClient({
      apiUrl: 'http://x/api',
      getToken: async () => 't',
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: init.body && JSON.parse(String(init.body)) });
        return new Response(JSON.stringify(body), { status, headers: { date: new Date(NOW).toUTCString() } });
      }) as typeof fetch,
    });

  test('reads GET /agent/pass; a 404 means no passes; a broken answer is an error', async () => {
    const data = { status: 'active', answersLeft: 5, expiresAt: new Date(NOW + 1000).toISOString(), ...TERMS, balanceEnough: true, usableBalance: 3, notice: '' };
    const seen: any[] = [];
    const r = await client(200, { success: true, data }, seen).pass();
    assert.equal(seen[0].url, 'http://x/api/agent/pass');
    assert.equal(r?.info.answersLeft, 5);
    assert.equal(r?.serverNow, Math.floor(NOW / 1000) * 1000);
    assert.equal(await client(404, { success: false }).pass(), null);
    await assert.rejects(client(200, { success: true, data: { status: 'none' } }).pass(), (e: any) => e.kind === 'server');
  });

  test('sends the agreed terms as acceptedPass, and keeps the refusal code', async () => {
    const seen: any[] = [];
    const c = client(409, { success: false, code: 'AI_PASS_LOW_BALANCE', message: 'm' }, seen);
    await assert.rejects(c.chat('rice', undefined, undefined, 'en', TERMS), (e: any) => e.code === 'AI_PASS_LOW_BALANCE' && e.status === 409);
    assert.deepEqual(seen[0].body, { text: 'rice', language: 'en', acceptedPass: TERMS });
  });
});

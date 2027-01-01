// HTTP client for the agent endpoints. Every call carries the customer's own
// login token; the app never holds any model key.
//
//   GET  {api}/agent/pass                   -> the wallet fee and the running pass (404: no passes here)
//   POST {api}/agent/chat                   -> { runId, sessionId }  (sends language, and the agreed pass terms)
//   GET  {api}/agent/runs/:id/events?after=N -> { finished, events }
//   POST {api}/agent/approve                -> ApproveResult
//   POST {api}/agent/check                  -> CheckResult (read-only)
//   POST {api}/agent/cancel                 -> { cancelled }
//   GET  {api}/agent/orders/:id/status      -> TrackingSnapshot (no model call)
//   POST {api}/agent/nudge                  -> ReminderResult
//   POST {api}/agent-reports                -> { reportId, alreadyReported }
//        (outside /agent, so a reply can still be reported after the
//        assistant is switched off)

import type { AssistantLanguage } from './language';
import { parsePass, type PassAnswer, type PassTerms } from './pass';
import type { ReminderParty, ReminderResult, TrackingSnapshot } from './tracking';
import type { ApproveResult, CheckResult, StoredEvent } from './types';

export type AgentApiErrorKind = 'signed_out' | 'unavailable' | 'rate_limited' | 'network' | 'server' | 'bad_request';

export class AgentApiError extends Error {
  constructor(
    readonly kind: AgentApiErrorKind,
    message: string,
    readonly status?: number,
    /** The server's own refusal code, e.g. AI_PASS_LOW_BALANCE. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'AgentApiError';
  }
}

export interface AgentClient {
  /**
   * One message, optionally with one photo (a JPEG or PNG data URL, at most
   * 1.5 MB), in the chosen reply language (Auto when not given).
   * `acceptedPass`: the terms the customer agreed to, when no pass is running.
   */
  chat(text: string, sessionId?: string, imageDataUrl?: string, language?: AssistantLanguage, acceptedPass?: PassTerms): Promise<{ runId: string; sessionId: string | null }>;
  /** The fee and the running pass, or null when this server has no passes. */
  pass(): Promise<PassAnswer | null>;
  events(runId: string, after: number): Promise<{ finished: boolean; events: StoredEvent[] }>;
  approve(proposalId: string): Promise<ApproveResult>;
  cancel(proposalId: string): Promise<{ cancelled: boolean }>;
  /** Is there an order for this proposal? Places nothing. */
  check(proposalId: string): Promise<CheckResult>;
  /** The backend's status for a placed order, plus any delay. No model call. */
  orderStatus(orderId: string): Promise<TrackingSnapshot>;
  /** A fixed, polite reminder to the restaurant or rider. */
  nudge(orderId: string, party: ReminderParty): Promise<ReminderResult>;
  /** Report the assistant's reply in one run. The server copies the reply text itself. */
  report(runId: string, reason: ReportReason): Promise<{ reportId: string; alreadyReported: boolean }>;
}

export const REPORT_REASONS = ['wrong', 'offensive', 'unsafe', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface AgentClientOptions {
  /** The app's API base, e.g. http://192.168.0.2:7001/api */
  apiUrl: string;
  /** The signed-in customer's token, or null when signed out. */
  getToken: () => Promise<string | null>;
  /** The saved address selected in the app, sent with each chat message for fee questions. The server only uses it if it is the customer's own. */
  getAddressId?: () => string | null | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_MESSAGES: Record<AgentApiErrorKind, string> = {
  signed_out: 'Please sign in again to use the assistant.',
  unavailable: 'The assistant is not available right now.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
  network: 'You seem to be offline. Check your connection and try again.',
  server: 'Something went wrong on our side. Please try again.',
  bad_request: 'That request could not be handled.',
};

function kindFor(status: number): AgentApiErrorKind {
  if (status === 401 || status === 403) return 'signed_out';
  if (status === 404 || status === 503) return 'unavailable';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'bad_request';
}

export function createAgentClient(opts: AgentClientOptions): AgentClient {
  const base = opts.apiUrl.replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;

  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ data: unknown; serverNow?: number }> {
    const token = await opts.getToken();
    if (!token) throw new AgentApiError('signed_out', DEFAULT_MESSAGES.signed_out);
    // AbortSignal.timeout is not available on every React Native engine.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: abort.signal,
      });
    } catch {
      throw new AgentApiError('network', DEFAULT_MESSAGES.network);
    } finally {
      clearTimeout(timer);
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const kind = kindFor(res.status);
      // Server text is shown only where it is meant for the customer.
      const useServerText = (kind === 'bad_request' || kind === 'rate_limited') && typeof json?.message === 'string';
      throw new AgentApiError(kind, useServerText ? json.message : DEFAULT_MESSAGES[kind], res.status, typeof json?.code === 'string' ? json.code : undefined);
    }
    const serverNow = Date.parse(res.headers?.get('date') ?? '');
    return { data: json?.data, ...(Number.isNaN(serverNow) ? {} : { serverNow }) };
  }
  const request = async <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => (await call(method, path, body)).data as T;

  return {
    chat: (text, sessionId, imageDataUrl, language, acceptedPass) => {
      const addressId = opts.getAddressId?.();
      return request('POST', '/agent/chat', {
        text,
        ...(addressId ? { addressId } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(imageDataUrl ? { imageDataUrl } : {}),
        language: language ?? 'auto',
        ...(acceptedPass ? { acceptedPass } : {}),
      });
    },
    pass: async () => {
      try {
        const { data, serverNow } = await call('GET', '/agent/pass');
        const info = parsePass(data);
        if (!info) throw new AgentApiError('server', DEFAULT_MESSAGES.server);
        return { info, serverNow };
      } catch (err) {
        if (err instanceof AgentApiError && err.status === 404) return null;
        throw err;
      }
    },
    events: (runId, after) => request('GET', `/agent/runs/${encodeURIComponent(runId)}/events?after=${after}`),
    approve: (proposalId) => request('POST', '/agent/approve', { proposalId }),
    cancel: (proposalId) => request('POST', '/agent/cancel', { proposalId }),
    check: (proposalId) => request('POST', '/agent/check', { proposalId }),
    orderStatus: (orderId) => request('GET', `/agent/orders/${encodeURIComponent(orderId)}/status`),
    nudge: (orderId, party) => request('POST', '/agent/nudge', { orderId, party }),
    report: (runId, reason) => request('POST', '/agent-reports', { runId, reason }),
  };
}

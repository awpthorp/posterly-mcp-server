import { createHash } from 'node:crypto';

/** How long an omitted key keeps an identical create on the original post. */
export const MCP_IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;

const MAX_KEY_LENGTH = 255;

/**
 * Stable JSON with sorted object keys, so two calls that differ only in
 * property order share a key. Undefined values are dropped. Matches the
 * spirit of lib/api-idempotency.ts stableStringify.
 */
export function stableIdempotencyString(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableIdempotencyString(entry)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableIdempotencyString(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * A caller-supplied key, or null when they left it out. Blank is treated as
 * omitted so a derived key can still protect the retry. Header values must
 * be printable ASCII or Node's fetch throws before the request is sent.
 */
export function explicitIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new Error('idempotency_key must be a string of 255 printable ASCII characters or fewer.');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_KEY_LENGTH || /[^\x20-\x7e]/.test(trimmed)) {
    throw new Error('idempotency_key must be a string of 255 printable ASCII characters or fewer.');
  }
  return trimmed;
}

/** Deterministic key for one normalised create, bucketed to a short window. */
export function deriveMcpIdempotencyKey(
  payload: unknown,
  nowMs: number = Date.now(),
  windowMs: number = MCP_IDEMPOTENCY_WINDOW_MS,
): string {
  const bucket = Math.floor(nowMs / windowMs);
  const hash = createHash('sha256').update(stableIdempotencyString(payload)).digest('hex');
  return `mcp-auto:${hash}:${bucket}`;
}

/** Caller key when present, otherwise the windowed hash of the payload. */
export function resolveMcpIdempotencyKey(explicit: unknown, payload: unknown, nowMs?: number): string {
  return explicitIdempotencyKey(explicit) ?? deriveMcpIdempotencyKey(payload, nowMs);
}

export function resolveBatchIdempotency(input: {
  batchKey: unknown;
  items: Array<{ explicitKey: unknown; payload: unknown }>;
  nowMs?: number;
}): { headerKey: string | null; itemKeys: Array<string | null> } {
  const headerKey = explicitIdempotencyKey(input.batchKey);
  if (headerKey) {
    return {
      headerKey,
      itemKeys: input.items.map((item) => explicitIdempotencyKey(item.explicitKey)),
    };
  }
  return {
    headerKey: null,
    itemKeys: input.items.map((item) => (
      explicitIdempotencyKey(item.explicitKey) ?? deriveMcpIdempotencyKey(item.payload, input.nowMs)
    )),
  };
}

/**
 * Invite confirms are the other create that honours Idempotency-Key.
 * Preview calls do not send one. A lost confirm retries inside the window
 * instead of emailing the teammate twice.
 */
export function resolveInviteIdempotencyKey(input: {
  explicit: unknown;
  confirm: boolean;
  workspaceId: string;
  email: string;
  role: string;
  brandIds?: string[] | null;
  resend?: boolean;
  previewId?: string | null;
  nowMs?: number;
}): string | null {
  if (input.confirm !== true) return null;
  return resolveMcpIdempotencyKey(input.explicit, {
    action: 'invite',
    workspace_id: input.workspaceId,
    email: input.email.trim().toLowerCase(),
    role: input.role,
    brand_ids: input.brandIds ? [...input.brandIds].sort() : null,
    resend: input.resend === true,
    preview_id: input.previewId || null,
  }, input.nowMs);
}

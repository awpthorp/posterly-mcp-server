/**
 * Mailchimp send safety for the MCP tools (hosted endpoint and npm stdio package).
 *
 * A Mailchimp post with `settings.mode: "send"` emails a customer's list at the
 * scheduled time and cannot be undone. The REST API refuses it unless the request
 * carries `confirm_send: true`; the MCP tools never let the agent supply that
 * flag. Instead they use the same preview-then-confirm step as the other
 * irreversible tools:
 *
 *   1. The agent calls create_post / update_post as usual. The tool sends it
 *      without `confirm_send`. REST answers 400 `mailchimp_send_not_confirmed`
 *      and names the audience and its contact count.
 *   2. The tool turns that answer into a preview (audience, contact count, "cannot
 *      be undone") with a preview_id, and nothing is created or changed.
 *   3. After the user approves, the agent calls the tool again with the same
 *      fields, confirm: true and that preview_id. Only then does the tool add
 *      `confirm_send: true` to the REST request.
 *
 * Pure functions only, so both surfaces and the tests share one copy.
 */

/** The REST error code for a send that was not confirmed. */
export const MAILCHIMP_SEND_NOT_CONFIRMED_CODE = 'mailchimp_send_not_confirmed';

export interface MailchimpSendPreviewInfo {
  message: string;
  audienceId: string | null;
  audienceName: string | null;
  audienceContacts: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads a REST error body. Returns the audience facts when the answer is
 * `mailchimp_send_not_confirmed`, otherwise null (an ordinary error or success).
 */
export function readMailchimpSendNotConfirmed(status: number, body: unknown): MailchimpSendPreviewInfo | null {
  if (status !== 400 || !isRecord(body) || body.code !== MAILCHIMP_SEND_NOT_CONFIRMED_CODE) return null;
  const send = isRecord(body.mailchimp_send) ? body.mailchimp_send : {};
  return {
    message: typeof body.error === 'string' ? body.error : 'Mailchimp will email an audience at the scheduled time.',
    audienceId: typeof send.audience_id === 'string' ? send.audience_id : null,
    audienceName: typeof send.audience_name === 'string' ? send.audience_name : null,
    audienceContacts: typeof send.audience_contacts === 'number' && Number.isFinite(send.audience_contacts) ? send.audience_contacts : null,
  };
}

/** The sentence the preview shows. Names the audience and contact count and says it cannot be undone. */
export function formatMailchimpSendPreview(info: MailchimpSendPreviewInfo): string {
  const audience = info.audienceName
    ? `the audience "${info.audienceName}"${info.audienceContacts !== null ? ` (${info.audienceContacts.toLocaleString('en-US')} ${info.audienceContacts === 1 ? 'contact' : 'contacts'})` : ''}`
    : `the audience ${info.audienceId ?? '(not chosen)'}`;
  return [
    `This email is set to SEND. Mailchimp will email ${audience} at the scheduled time. Once it is sent it cannot be undone or recalled.`,
    'Show this to the user, with the subject and the email text, and ask whether to send it to that audience. If they only want it saved, set mode to draft instead: a draft sends nothing.',
  ].join('\n\n');
}

/** True when a create/update request asks for `settings.mode: "send"` (the only mode that emails a list). */
export function requestsMailchimpSend(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  return [payload.settings, payload.platform_settings].some((settings) => isRecord(settings) && settings.mode === 'send');
}

/** Why create_posts_batch will not take a Mailchimp email set to send. */
export const MAILCHIMP_BATCH_SEND_REFUSAL =
  'A Mailchimp email set to send cannot be created in a batch. Create it with create_post so the audience can be confirmed first, or set mode to draft to leave it as a draft in Mailchimp.';

/**
 * A copy of the request body with every agent-supplied `confirm_send` removed
 * (top level and inside `settings`). The agent can never confirm a send itself.
 */
export function withoutAgentConfirmSend<T extends Record<string, any>>(payload: T): T {
  if (!isRecord(payload)) return payload;
  const next: Record<string, any> = { ...payload };
  delete next.confirm_send;
  if (isRecord(next.settings)) {
    const settings: Record<string, any> = { ...next.settings };
    delete settings.confirm_send;
    next.settings = settings;
  }
  return next as T;
}

/**
 * A copy of the request body with a top-level `confirm_send: true` (REST reads it
 * there as well as in `settings`). Only call it after a verified preview.
 */
export function withConfirmedSend<T extends Record<string, any>>(payload: T): T {
  return { ...withoutAgentConfirmSend(payload), confirm_send: true } as unknown as T;
}

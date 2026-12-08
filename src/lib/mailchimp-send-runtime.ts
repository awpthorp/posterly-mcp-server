/**
 * Stdio side of the Mailchimp send safety (see mailchimp-send.ts for the flow).
 * Wraps one write call so that a Mailchimp email set to send never goes out on
 * the agent's say-so: the first call is sent without `confirm_send`, the API's
 * refusal becomes a preview naming the audience, and only a call that repeats
 * the same fields with confirm: true and the preview_id adds `confirm_send`.
 */

import { MailchimpSendNotConfirmedError } from './api-client.js';
import { formatMailchimpSendPreview } from './mailchimp-send.js';
import { previewThenConfirm, type ToolContext } from './tool-runtime.js';

const MAILCHIMP_SEND_ACTION = 'mailchimp_send';

export async function runMailchimpSendGuarded(opts: {
  tool: string;
  /** The normalised request, without confirm_send. The preview and the confirm call must hash identically. */
  args: Record<string, any>;
  previewId?: string | null;
  ctx: ToolContext;
  /** Sends the request. `confirmed` adds confirm_send: true. Throws MailchimpSendNotConfirmedError when the API refuses an unconfirmed send. */
  run: (confirmed: boolean) => Promise<string>;
}): Promise<string> {
  const { tool, args } = opts;
  // An old tool name (an alias) keeps its one-step confirm for ordinary writes, but a Mailchimp send never
  // does: the preview is always required, whatever name the call came in under.
  const ctx: ToolContext = { ...opts.ctx, legacyConfirm: false };
  const base = { tool, action: MAILCHIMP_SEND_ACTION, nonce: true, legacyRefusal: '', ctx };
  if (typeof opts.previewId === 'string' && opts.previewId) {
    return previewThenConfirm({
      ...base,
      args: { ...args, confirm: true, preview_id: opts.previewId },
      describe: async () => '',
      run: () => opts.run(true),
    });
  }
  try {
    return await opts.run(false);
  } catch (error) {
    if (!(error instanceof MailchimpSendNotConfirmedError)) throw error;
    const info = error.info;
    return previewThenConfirm({
      ...base,
      args: { ...args, confirm: false },
      describe: async () => formatMailchimpSendPreview(info),
      run: () => opts.run(true),
    });
  }
}

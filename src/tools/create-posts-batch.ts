import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { dashboardUrlForPostList, formatLocalDateTime } from '../lib/format.js';
import { resolveBatchIdempotency } from '../lib/idempotency.js';
import { MAILCHIMP_BATCH_SEND_REFUSAL, requestsMailchimpSend, withoutAgentConfirmSend } from '../lib/mailchimp-send.js';
import { buildCreatePostPayload, createAccountPlatformResolver, createPostPayloadInputSchema, type CreatePostPayloadInput } from './create-post.js';

export const createPostsBatchTool = {
  name: 'create_posts_batch',
  description:
    'Create 1-25 draft, scheduled, or immediate social posts in one API request. Pass `status: "draft"` on an item to save it as a draft without scheduling or publishing. Otherwise this is a DESTRUCTIVE WRITE that creates content on the user\'s real social accounts - once scheduled_at passes, posts may go public and cannot be un-posted.\n\n' +
    'REQUIRED BEFORE CALLING:\n' +
    '1. Call `whoami` at the start of any new session to confirm which workspace and user you are acting for.\n' +
    '2. Show the user a preview of EVERY post: account/platform, final caption or thread text, scheduled time in their timezone, media, platform settings, and workspace.\n' +
    '3. Get explicit confirmation for the whole batch before calling. Do not infer consent from an earlier content plan.\n\n' +
    'AFTER CALLING: Summarize the batch result in natural language, include the posterly dashboard link returned by the tool, and avoid narrating raw HTTP, curl, or API plumbing.\n\n' +
    'Each item accepts the same fields as `create_post`, including `thread_posts`, `platform_settings`, `instagram_settings`, media URLs, workspace_id, and idempotency_key. For TikTok, an item with no `platform_settings.privacy_level` publishes directly using the saved audience, else public, and returns `tiktok_audience_defaulted` (tell the person); `post_mode: "inbox"` sends it to the app. The endpoint may partially succeed; failed items are returned with their index.\n\n' +
    'Each post counts toward the workspace post-create cap. Use this for a script creating many posts, instead of looping create_post.\n\n' +
    'IDEMPOTENCY: If this call errors, times out, or the response is lost, other than a 429, retry with the same idempotency_key (and the same per-item keys). On a 429, wait for retry_after first, because retrying sooner will fail. If you omit them, an identical batch within about 10 minutes returns the original posts instead of creating them again (deduplicated: true, original post id). When a result is unclear, call get_post or list_posts before creating again.',
  inputSchema: z.object({
    posts: z
      .array(createPostPayloadInputSchema)
      .min(1)
      .max(25)
      .describe('Posts to create. Each item uses the same schema as create_post, including an optional idempotency_key.'),
    idempotency_key: z
      .string()
      .max(255)
      .optional()
      .describe('Optional retry key for the whole batch. Reuse it when the batch errors or the response is lost. Per-item idempotency_key wins for that item. If both are omitted, each item gets its own key for about 10 minutes.'),
    confirm: z.literal(true).describe('Must be true after explicit user confirmation of every post in the batch.'),
  }),

  async execute(client: PosterlyClient, input: { posts: CreatePostPayloadInput[]; idempotency_key?: string; confirm: true }) {
    if (input.confirm !== true) {
      throw new Error('Refusing to create batch posts without confirm=true after explicit user confirmation.');
    }
    // One resolver shared across the whole batch: createAccountPlatformResolver
    // caches its accounts lookup per workspace_id, so N items that all need
    // thread_posts platform resolution for the same workspace still cost one
    // listAccounts() call, not N.
    const resolvePlatform = createAccountPlatformResolver(client);
    const payloads = await Promise.all(input.posts.map(async (post, index) => {
      try {
        const payload = withoutAgentConfirmSend(await buildCreatePostPayload(post, resolvePlatform));
        // A send is confirmed one email at a time (create_post shows the audience first).
        if (requestsMailchimpSend(payload)) throw new Error(MAILCHIMP_BATCH_SEND_REFUSAL);
        return payload;
      } catch (error: any) {
        throw new Error(`Item ${index}: ${error?.message || 'invalid post input'}`);
      }
    }));
    const plan = resolveBatchIdempotency({
      batchKey: input.idempotency_key,
      items: input.posts.map((post, index) => ({
        explicitKey: post.idempotency_key,
        payload: payloads[index],
      })),
    });
    const posts = payloads.map((payload, index) => {
      const itemKey = plan.itemKeys[index];
      return itemKey ? { ...payload, idempotency_key: itemKey } : payload;
    });
    const result = await client.createPostsBatch({ posts }, { idempotencyKey: plan.headerKey });

    const createdPosts = result.posts.map((item) => item.post);
    const dashboardUrl = dashboardUrlForPostList(createdPosts);
    const lines = [
      'Batch create completed.',
      `• Total: ${result.total}`,
      `• Created: ${result.created}`,
      `• Replayed: ${result.replayed}`,
      `• Failed: ${result.failed}`,
      `• View in posterly: ${dashboardUrl}`,
    ];

    for (const item of result.posts.slice(0, 25)) {
      const post = item.post as Record<string, any>;
      const when = post.status === 'draft'
        ? 'draft (unscheduled)'
        : (post.scheduled_at ? formatLocalDateTime(post.scheduled_at) : 'now');
      lines.push(
        `• [${item.index}] ID ${post.id} ${post.platform || 'unknown'} ${post.post_type || 'post'} ${post.status || 'created'} at ${when}${post.status === 'draft' && post.editor_url ? ` (${post.editor_url})` : ''}${item.replayed ? ` (deduplicated: true, original post id: ${post.id})` : ''}`,
      );
    }

    for (const error of result.errors.slice(0, 25)) {
      lines.push(`• [${error.index}] ERROR ${error.status}: ${error.error}`);
    }

    for (const item of result.posts.slice(0, 25)) {
      const warnings = item.warnings || [];
      for (const warning of warnings) {
        lines.push(warning.code === 'tiktok_audience_defaulted'
          ? `• [${item.index}] ${warning.message}`
          : `• [${item.index}] WARNING ${warning.message || warning.code}`);
      }
    }

    lines.push(
      '',
      'Next step for the AI agent: tell the user which posts were created, share the dashboard link above, and ask whether they want to review the queue, adjust anything, or create the next post.',
    );

    return lines.join('\n');
  },
};

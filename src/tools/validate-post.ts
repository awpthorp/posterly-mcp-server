import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { formatBrandComplianceSection } from '../lib/brand-compliance-text.js';
import {
  buildCreatePostPayload,
  createAccountPlatformResolver,
  createPostPayloadInputSchema,
} from './create-post.js';

export const validatePostInputSchema = createPostPayloadInputSchema.extend({
  brand_compliance: z
    .boolean()
    .optional()
    .describe('Advisory brand name and competitor checks; never blocks. Needs accounts:read.'),
});

export type ValidatePostInput = Parameters<typeof buildCreatePostPayload>[0] & { brand_compliance?: boolean };

export const validatePostTool = {
  name: 'validate_post',
  description:
    'Validate and normalize one post without creating it. This does not create a post, copy third-party media, consume post-item or storage quota, reserve X quota, emit webhooks, or enqueue publication. It may record an already-uploaded file so the media check can run. It uses its own limit of 300 an hour per key and does not spend the create limit. Third-party media may return remote_media_not_materialized because live create performs storage copy and final byte validation. Use this before showing the final preview and asking for confirmation to call create_post. Advisory brand name and competitor checks with brand_compliance=true; never blocks.',
  inputSchema: validatePostInputSchema,

  async execute(client: PosterlyClient, input: ValidatePostInput) {
    const { brand_compliance: brandCompliance, ...postInput } = input;
    const payload = await buildCreatePostPayload(postInput, createAccountPlatformResolver(client));
    const result = await client.validatePost(payload, { brandCompliance: brandCompliance === true });

    const lines = [
      'Post validation passed.',
      `• Platform: ${result.normalized.platform}`,
      `• Account ID: ${result.normalized.account_id}`,
      `• Type: ${result.normalized.post_type}`,
      `• Scheduled: ${result.normalized.scheduled_at}`,
      `• Workspace: ${result.normalized.workspace_id || 'personal/default'}`,
      `• Would create: ${result.would_create.status}`,
    ];

    if (result.warnings.length > 0) {
      lines.push('• Warnings:');
      for (const warning of result.warnings) {
        lines.push(`  - ${warning.code}: ${warning.message}`);
      }
    }

    const complianceSection = formatBrandComplianceSection(result.brand_compliance);
    if (complianceSection) lines.push('', complianceSection, '');

    lines.push('Show the final preview and obtain explicit confirmation before calling create_post.');
    return lines.join('\n');
  },
};

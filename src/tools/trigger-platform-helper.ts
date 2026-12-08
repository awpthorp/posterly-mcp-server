import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { PLATFORM_HELPER_NAMES, SUPPORTED_PLATFORM_INPUTS, SUPPORTED_PLATFORM_IDS, EMAIL_PLATFORM_HELPER_NAMES, EMAIL_PLATFORM_INPUTS } from '../generated/platform-manifest.js';

export const triggerPlatformHelperTool = {
  name: 'trigger_platform_helper',
  description:
    `Run account-specific platform helper discovery. Available helpers: ${[...PLATFORM_HELPER_NAMES, ...EMAIL_PLATFORM_HELPER_NAMES].join(', ')}. mailchimp.audiences lists the audiences an email can go to, with each contact count (pass params { refresh: true } to read them from Mailchimp again); Mailchimp is an email tool that is rolling out, not one of the 18 social platforms.`,
  inputSchema: z.object({
    helper: z.enum([...PLATFORM_HELPER_NAMES, ...EMAIL_PLATFORM_HELPER_NAMES]),
    account_id: z
      .string()
      .optional()
      .describe('Connected social account ID when the helper needs account context.'),
    platform: z
      .enum([...SUPPORTED_PLATFORM_INPUTS, ...EMAIL_PLATFORM_INPUTS])
      .optional()
      .describe(`Platform hint when no account_id is supplied. Supported: ${SUPPORTED_PLATFORM_IDS.join(', ')}. Email tool: mailchimp.`),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Helper inputs. linkedin.company_lookup needs { vanity: the company vanity name or company page URL }. instagram.audio finds music and sounds for a Reel and takes { type: music or original_sound, q: search text (omit for trending), audio_id: look up one }. mailchimp.audiences takes { refresh: true } to re-read the audiences from Mailchimp.'),
  }),

  async execute(
    client: PosterlyClient,
    input: {
      helper: string;
      account_id?: string;
      platform?: string;
      params?: Record<string, unknown>;
    },
  ) {
    const result = await client.triggerPlatformHelper(input);
    return JSON.stringify(result, null, 2);
  },
};

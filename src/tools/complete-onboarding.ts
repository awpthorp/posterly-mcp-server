import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { code, mdSuccess } from '../lib/format.js';

export const completeOnboardingTool = {
  name: 'complete_onboarding',
  description:
    'Finish posterly onboarding IN THIS conversation, for people who signed up through an AI app. Call whoami first: only when onboarding.completed is false, ask what to call them and their IANA timezone (for example Europe/London), then call this with name and timezone. It saves the same About you answers as the web onboarding and marks onboarding complete, so the dashboard and connect links open directly. Never call it, and never ask the onboarding questions, when onboarding.completed is already true. Next, offer create_connect_session for the network they want to post to first.',
  inputSchema: z.object({
    name: z
      .string()
      .min(1)
      .max(36)
      .optional()
      .describe('What to call the user (their display name in posterly). A name already taken gets a short suffix, which the result reports.'),
    timezone: z
      .string()
      .optional()
      .describe('IANA timezone such as Europe/London or America/New_York. Free text such as a city name is rejected so you can ask again.'),
    complete: z
      .boolean()
      .optional()
      .describe('Mark onboarding complete (default true). Pass false to save name or timezone only.'),
  }),

  async execute(client: PosterlyClient, input: { name?: string; timezone?: string; complete?: boolean }) {
    const result = await client.completeOnboarding({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.complete === false ? { complete: false } : {}),
    });
    const rows: Array<[string, string]> = [
      ['Name', result.saved.name ? code(result.saved.name) : 'unchanged'],
      ['Timezone', result.saved.timezone ? code(result.saved.timezone) : 'unchanged'],
      ['Onboarding', result.onboarding?.completed ? 'complete' : 'not complete yet'],
    ];
    if (result.saved.name_adjusted) rows.push(['Note', 'That name was taken, so a short suffix was added.']);
    const accounts = result.onboarding?.accounts_connected ?? 0;
    const next = accounts > 0
      ? 'Help the user schedule a post.'
      : 'Ask which network they want first, then call create_connect_session and share its connect_url.';
    return mdSuccess('Onboarding saved', rows, next);
  },
};

import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { formatIsoTimestamp, mdEmpty, mdTable, mdTitle, slotLocalDate, slotTimeZoneNote, starGlyphs } from '../lib/format.js';

const SUGGESTED_BASIS_LABELS: Record<string, string> = {
  yours: 'Based on your posts',
  platform: 'Popular on this platform',
  default: 'Good default',
};

const SLOT_SCHEDULE_HINT = 'Pass the UTC value to create_post as scheduled_at.';
const SLOT_UNKNOWN_TIMEZONE_HINT = 'Local time uses the timezone you passed, or, if you left it out, the saved timezone, then UTC.';

export const findSlotTool = {
  name: 'find_available_slot',
  description:
    'Find available time slots for posting. Respects a 1-hour gap between posts and preferred hours (8am-10pm in the given timezone). Returns up to 10 slots. Without timezone it uses the saved user timezone (in a shared workspace, the timezone of that workspace first), then UTC; the result names the timezone used and where it came from, and says so when it fell back to UTC. Each slot includes the UTC instant to pass as scheduled_at. Pass workspace_id to only avoid collisions with posts in that workspace. strategy "best_engagement" (needs account_ids) ranks the next 7 days by when these accounts get the most engagement, with a 1-5 star rating and a reason per slot.',
  inputSchema: z.object({
    account_ids: z
      .array(z.string())
      .optional()
      .describe('Filter slots for specific account IDs'),
    timezone: z
      .string()
      .optional()
      .describe('IANA timezone (e.g. Asia/Dubai, Europe/London). Defaults to the saved user timezone (in a shared workspace, the timezone of that workspace first), then UTC.'),
    count: z
      .number()
      .min(1)
      .max(10)
      .optional()
      .describe('Number of slots to return (max 10). Default 5 for next_free, 3 for best_engagement.'),
    workspace_id: z
      .string()
      .optional()
      .describe('Scope slot-finding to a single workspace (get IDs via whoami).'),
    strategy: z
      .enum(['next_free', 'best_engagement'])
      .optional()
      .describe('next_free (default): earliest free slots. best_engagement: best times by engagement (requires account_ids).'),
  }),

  async execute(
    client: PosterlyClient,
    input: {
      account_ids?: string[];
      timezone?: string;
      count?: number;
      workspace_id?: string;
      strategy?: 'next_free' | 'best_engagement';
    }
  ) {
    if (input.strategy === 'best_engagement') {
      const accountIds = (input.account_ids || []).filter(Boolean);
      if (accountIds.length === 0) {
        throw new Error('strategy "best_engagement" needs account_ids (get them from list_accounts).');
      }
      const result = await client.findSuggestedSlots({
        account_ids: accountIds,
        timezone: input.timezone,
        count: input.count,
        workspace_id: input.workspace_id,
      });
      const slots = Array.isArray(result.slots) ? result.slots : [];
      if (slots.length === 0) {
        return mdEmpty('suggested slots', 'No suggested slots are free in the next 7 days.');
      }
      const timeZoneNote = slotTimeZoneNote(result);
      const basis = result.basis_label || SUGGESTED_BASIS_LABELS[result.basis] || 'Good default';
      return [
        mdTitle(`Best times to post (${slots.length})`),
        `Basis: ${basis}`,
        ...(timeZoneNote ? [timeZoneNote] : []),
        // local_time already carries the date in the requested timezone, so
        // no separate Date column (a machine-local date could disagree).
        mdTable(
          ['Option', 'Local time', 'UTC', 'Rating', 'Why'],
          slots.map((slot, index) => [
            index + 1,
            slot.local_time,
            slot.time ? formatIsoTimestamp(slot.time) : 'n/a',
            starGlyphs(slot.stars, slot.basis === 'default'),
            slot.reason || 'n/a',
          ]),
        ),
      ].join('\n\n');
    }

    const result = await client.findAvailableSlots(input);
    const slots = result.slots;

    if (slots.length === 0) {
      return mdEmpty('available slots', 'No available posting slots were found in the next 14 days.');
    }

    const timeZoneNote = slotTimeZoneNote(result);
    return [
      mdTitle(`Available posting slots (${slots.length})`),
      ...(timeZoneNote ? [timeZoneNote] : []),
      mdTable(
        ['Option', 'Local time', 'Date', 'UTC'],
        slots.map((slot, index) => [
          index + 1,
          slot.local_time,
          slotLocalDate(slot.time, result.timezone),
          formatIsoTimestamp(slot.time),
        ]),
      ),
      timeZoneNote ? SLOT_SCHEDULE_HINT : `${SLOT_SCHEDULE_HINT} ${SLOT_UNKNOWN_TIMEZONE_HINT}`,
    ].join('\n\n');
  },
};

import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { mdBullets, mdKeyValue, mdSection, mdTitle } from '../lib/format.js';
import { validateArgs, type ToolContext } from '../lib/tool-runtime.js';

const TIERS = ['starter', 'pro', 'power_user', 'agency'] as const;
const INTERVALS = ['week', 'month', 'year'] as const;

function formatPlans(data: any): string {
  const current = data?.current || {};
  const start = data?.start_paid_now;
  const plans: any[] = Array.isArray(data?.plans) ? data.plans : [];
  const lines = plans.map((plan) => {
    const unlocks = Array.isArray(plan.unlocks_vs_trial) && plan.unlocks_vs_trial.length
      ? ` Unlocks: ${plan.unlocks_vs_trial.join('; ')}.`
      : '';
    return `${plan.name} (${plan.relationship}): $${plan.monthly_price}/month or $${plan.yearly_price}/year, ${plan.max_accounts} connected accounts, ${plan.included_credits} AI credits a month.${unlocks}`;
  });
  const startLine = start?.available
    ? `Starting the paid plan ends the trial today and charges ${start.amount || 'the saved card'} today${start.breakdown ? ` (${start.breakdown})` : ''}. Renewal: ${start.renewal_line || 'shown on the confirm page'}.`
    : 'Starting the paid plan now is not available on this subscription.';
  return [
    mdTitle('posterly plans'),
    mdSection('Current plan', mdKeyValue([
      ['Tier', current.tier || 'unknown'],
      ['Status', current.status || 'unknown'],
      ['Billing cycle', current.interval || 'unknown'],
    ])),
    startLine,
    lines.length ? mdSection('Plans', mdBullets(lines)) : '',
    data?.how_to_confirm || 'Call manage_plan with action confirm_link. That call does not charge the card.',
  ].filter(Boolean).join('\n\n');
}

function formatConfirm(data: any): string {
  return [
    mdTitle('Confirm link, nothing charged'),
    data?.instructions || 'Send this link to the human. They confirm the price. Opening it does not charge the card.',
    mdSection('Link', mdKeyValue([
      ['Confirm URL', data?.confirm_url || 'n/a'],
      ['Expires', data?.expires_at || 'n/a'],
      ['Single use', data?.single_use ? 'yes' : 'no'],
      ['Bound to this account', data?.bound_to_account ? 'yes' : 'no'],
      ['Charges on this call', 'no'],
    ])),
  ].filter(Boolean).join('\n\n');
}

export const managePlanTool = {
  name: 'manage_plan',
  description:
    'Plans and the paid-plan link. action=list: plans, prices and the charge today to start the paid plan. action=confirm_link: a single-use 30-minute link for the human to confirm the price; omit tier and interval to start the current plan. This tool never charges the card (upgrade_subscription and manage_extra_account charge it only after the user agrees to their quote). A trial link needs billing:read. Changing a paid plan also needs billing:write. A confirm link that changes plan during a free trial keeps the trial when the billing cycle stays the same: nothing is charged today, the first payment is on the trial end date, and a discount stays unless the page says: Your current discount does not apply to the new plan, so it will be removed. Switching the billing cycle during a free trial waits until the trial ends. Starting the current plan still ends the trial and charges today.',
  inputSchema: z.object({
    action: z.enum(['list', 'confirm_link']),
    tier: z.enum(TIERS).optional(),
    interval: z.enum(INTERVALS).optional(),
  }),

  async execute(client: PosterlyClient, input: unknown, ctx: ToolContext) {
    const { args } = validateArgs(ctx, 'manage_plan', input);
    if (args.action === 'list') {
      return formatPlans(await client.listPlans());
    }
    if (Boolean(args.tier) !== Boolean(args.interval)) {
      throw new Error('Pass both tier and interval to choose a plan, or neither to start the current plan.');
    }
    const result = await client.createPlanConfirmLink(
      args.tier
        ? { intent: 'change_plan', tier: args.tier, interval: args.interval }
        : { intent: 'start_paid_now' },
    );
    return formatConfirm(result);
  },
};

import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { formatGbpCategoryCatalog, formatGbpLocationProfile } from '../lib/gbp-location-preview.js';
import { validateArgs, type ToolContext } from '../lib/tool-runtime.js';

const LOCATION_ID_DESCRIPTION = 'Google Business numeric location id (the location_id/platform_user_id from list_accounts, e.g. "197940849675145390"). NOT the ChIJ... Place ID from list_google_business_reviews view=review_link. Prefer account_id.';

type ListLocationInput = {
  view?: 'profile' | 'categories';
  workspace_id?: string;
  account_id?: number;
  location_id?: string;
  include_google_updated?: boolean;
  region_code?: string;
  language_code?: string;
  category_view?: 'BASIC' | 'FULL';
  prefix?: string;
  page_size?: number;
  page_token?: string;
};

export const listGoogleBusinessLocationsTool = {
  name: 'list_google_business_locations',
  description:
    'Read a Google Business location profile or look up Google Business categories. view=profile (default): read title, description, primary and additional categories, services, phone numbers, website URL, regular opening hours, attributes, and pending-review status for one location (pass account_id or location_id). view=categories: search Google Business categories via categories.list (region_code and language_code required, optional prefix filter, category_view BASIC or FULL, page_size up to 100, page_token). Stays off until location edits are switched on, and does not call Google while it is off.',
  inputSchema: z.object({
    view: z.enum(['profile', 'categories']).optional().describe('profile (default) or categories.'),
    workspace_id: z.string().optional().describe('Filter to a workspace ID from whoami.'),
    account_id: z.number().int().positive().optional().describe('Google Business account ID from list_accounts.'),
    location_id: z.string().optional().describe(LOCATION_ID_DESCRIPTION),
    include_google_updated: z.boolean().optional().describe('profile: when true, also check Google-suggested updates (the getGoogleUpdated method).'),
    region_code: z.string().optional().describe('categories: two-letter ISO country code, e.g. US or GB.'),
    language_code: z.string().optional().describe('categories: BCP-47 language code, e.g. en or en-GB.'),
    category_view: z.enum(['BASIC', 'FULL']).optional().describe('categories: BASIC (default) or FULL (includes service types and more-hours types).'),
    prefix: z.string().optional().describe('categories: optional category display name prefix filter.'),
    page_size: z.number().int().min(1).max(100).optional().describe('categories: max results per page (1 to 100, default 50).'),
    page_token: z.string().optional().describe('categories: next_page_token from a previous categories response.'),
  }),

  async execute(client: PosterlyClient, input: ListLocationInput, ctx: ToolContext) {
    const { mode, args } = validateArgs(ctx, 'list_google_business_locations', input);
    if (mode === 'categories') {
      const result = await client.listGoogleBusinessCategories({
        workspace_id: args.workspace_id,
        account_id: args.account_id,
        location_id: args.location_id,
        region_code: args.region_code,
        language_code: args.language_code,
        category_view: args.category_view,
        prefix: args.prefix,
        page_size: args.page_size,
        page_token: args.page_token,
      });
      return formatGbpCategoryCatalog(result);
    }
    const result = await client.listGoogleBusinessLocation({
      workspace_id: args.workspace_id,
      account_id: args.account_id,
      location_id: args.location_id,
      include_google_updated: args.include_google_updated,
    });
    return formatGbpLocationProfile(result);
  },
};

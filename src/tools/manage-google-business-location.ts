import { z } from 'zod';
import type { PosterlyClient } from '../lib/api-client.js';
import { code, mdKeyValue, mdSection } from '../lib/format.js';
import { parsePreviewToken, previewFailureMessage } from '../lib/preview-token-core.js';
import { omitKeys, previewThenConfirm, readForPreview, validateArgs, type ToolContext } from '../lib/tool-runtime.js';
import {
  formatGbpLocationUpdateOutcome,
  GBP_CLEAR_SERVICES_WARNING,
  GBP_CLOSED_DAYS_NOTE,
  GBP_LIVE_LISTING_CHANGED_ERROR,
  GBP_PRIMARY_CATEGORY_SUSPENSION_WARNING,
  GBP_TITLE_SUSPENSION_WARNING,
  gbpAttributeLines,
  gbpCategoriesLines,
  gbpCurrentAttributesFor,
  gbpPeriodLines,
  gbpPhoneNumbersLines,
  gbpProposedCategoriesLines,
  gbpProposedPhoneNumbersLines,
  gbpProposedServiceItemLines,
  gbpServiceItemLines,
  gbpTextValueLine,
  hasExplicitAdditionalCategories,
  hasExplicitAdditionalPhones,
  resolveGbpCategoriesForWrite,
  resolveGbpPhoneNumbersForWrite,
} from '../lib/gbp-location-preview.js';

const LOCATION_ID_DESCRIPTION = 'Google Business numeric location id (the location_id/platform_user_id from list_accounts, e.g. "197940849675145390"). NOT the ChIJ... Place ID from list_google_business_reviews view=review_link. Prefer account_id.';

const periodSchema = z.object({
  open_day: z.string(),
  open_time: z.string(),
  close_day: z.string(),
  close_time: z.string(),
});

const attributeSchema = z.object({
  name: z.string(),
  value_type: z.enum(['BOOL', 'URL', 'ENUM']),
  values: z.array(z.union([z.boolean(), z.string()])).min(1).max(5),
});

const categoriesSchema = z.object({
  primary_category: z.string(),
  additional_categories: z.array(z.string()).max(9).optional(),
});

const phoneNumbersSchema = z.object({
  primary_phone: z.string(),
  additional_phones: z.array(z.string()).max(2).optional(),
});

const serviceItemSchema = z.object({
  structured_service_item: z.object({
    service_type_id: z.string(),
    description: z.string().max(300).optional(),
  }).optional(),
  free_form_service_item: z.object({
    category: z.string(),
    label: z.object({
      display_name: z.string().max(250),
      description: z.string().max(300).optional(),
      language_code: z.string().optional(),
    }),
  }).optional(),
  price: z.object({
    currency_code: z.string(),
    units: z.union([z.string(), z.number()]).optional(),
    nanos: z.number().int().optional(),
  }).optional(),
});

type ManageLocationAction =
  | 'update_hours'
  | 'update_attributes'
  | 'update_description'
  | 'update_categories'
  | 'update_services'
  | 'update_title'
  | 'update_phones'
  | 'update_website';

type ManageLocationInput = {
  action: ManageLocationAction;
  workspace_id?: string;
  account_id?: number;
  location_id?: string;
  regular_hours?: { periods: Array<{ open_day: string; open_time: string; close_day: string; close_time: string }> };
  attributes?: Array<{ name: string; value_type: 'BOOL' | 'URL' | 'ENUM'; values: Array<boolean | string> }>;
  description?: string;
  categories?: {
    primary_category: string;
    additional_categories?: string[];
    carried_over_additional_categories?: boolean;
  };
  service_items?: Array<Record<string, unknown>>;
  title?: string;
  phone_numbers?: {
    primary_phone: string;
    additional_phones?: string[];
    carried_over_additional_phones?: boolean;
  };
  website_uri?: string;
  confirm?: boolean;
  preview_id?: string;
};

function locationRows(input: ManageLocationInput): Array<[string, string | undefined]> {
  return [
    ['Account ID', input.account_id !== undefined ? code(input.account_id) : undefined],
    ['Location ID', input.location_id ? code(input.location_id) : undefined],
    ['Workspace', input.workspace_id ? code(input.workspace_id) : undefined],
  ];
}

async function readCurrentLocationOrThrow(client: PosterlyClient, input: ManageLocationInput): Promise<Record<string, any>> {
  const read = await readForPreview(() => client.listGoogleBusinessLocation({
    workspace_id: input.workspace_id,
    account_id: input.account_id,
    location_id: input.location_id,
  }));
  if (!read.ok) {
    if (/switched off/i.test(read.error)) {
      throw new Error('Google Business location edits are switched off, so no confirmable preview was issued and nothing was read from Google.');
    }
    throw new Error(`posterly could not read the current Google Business location (${read.error}), so no confirmable preview was issued.`);
  }
  if (read.data?.enabled !== true) {
    throw new Error('Google Business location edits are switched off, so no confirmable preview was issued and nothing was read from Google.');
  }
  return read.data;
}

function assertPreviewTokenPresentForConfirm(input: ManageLocationInput, ctx: ToolContext): void {
  if (ctx.legacyConfirm) return;
  const token = input.preview_id;
  if (typeof token !== 'string' || !token) throw new Error(previewFailureMessage('missing'));
  if (!parsePreviewToken(token)) throw new Error(previewFailureMessage('malformed'));
}

export const manageGoogleBusinessLocationTool = {
  name: 'manage_google_business_location',
  description:
    'Update a Google Business location profile, hours, or attributes (one field group per call). Actions: update_hours (regular_hours.periods), update_attributes (attributes), update_description (description, max 750 chars, no URLs or phone numbers), update_categories (categories with primary_category and up to 9 additional_categories; carries over existing additional categories when omitted), update_services (service_items, replaces the full list or clears services when empty; free-form categories must belong to the location), update_title (title), update_phones (phone_numbers with primary_phone and up to 2 additional_phones; carries over existing additional phones when omitted), update_website (website_uri). Every action uses preview then confirm with a one-time token: call without confirm to get a preview and preview_id, show it to the user, then call again with confirm=true and that preview_id. Title and primary category edits warn that Google may hold the change for review and that an inaccurate name or category can get the listing suspended. Stays off until location edits are switched on; a confirm while it is off changes nothing and does not call Google.',
  inputSchema: z.object({
    action: z.enum([
      'update_hours',
      'update_attributes',
      'update_description',
      'update_categories',
      'update_services',
      'update_title',
      'update_phones',
      'update_website',
    ]).describe('Which location field group to update.'),
    workspace_id: z.string().optional().describe('Filter to a workspace ID from whoami.'),
    account_id: z.number().int().positive().optional().describe('Google Business account ID from list_accounts.'),
    location_id: z.string().optional().describe(LOCATION_ID_DESCRIPTION),
    regular_hours: z.object({ periods: z.array(periodSchema).min(1).max(14) }).optional().describe('update_hours: opening periods. Days are MONDAY-SUNDAY. Times are HH:MM.'),
    attributes: z.array(attributeSchema).min(1).max(20).optional().describe('update_attributes: attributes to set. URL values must be https. Names look like attributes/has_wifi.'),
    description: z.string().min(1).max(750).optional().describe('update_description: business description (max 750 chars, no URLs or phone numbers).'),
    categories: categoriesSchema.optional().describe('update_categories: { primary_category, additional_categories? } with categories/gcid:... resource names (max 9 additional; existing additional categories are carried over when omitted).'),
    service_items: z.array(serviceItemSchema).max(100).optional().describe('update_services: full replacement list of structured_service_item or free_form_service_item entries (pass [] to clear all services).'),
    title: z.string().min(1).max(300).optional().describe('update_title: public business title on Google.'),
    phone_numbers: phoneNumbersSchema.optional().describe('update_phones: { primary_phone, additional_phones? } (up to 2 additional; existing additional phones are carried over when omitted).'),
    website_uri: z.string().min(1).max(2048).optional().describe('update_website: public website URL (http or https).'),
    confirm: z.boolean().optional().describe('Leave out to get a preview; true only with the preview_id after the user approved it.'),
    preview_id: z.string().optional().describe('The preview_id from the preview call. Required with confirm: true.'),
  }),

  async execute(client: PosterlyClient, input: ManageLocationInput, ctx: ToolContext) {
    const { mode, args } = validateArgs(ctx, 'manage_google_business_location', input);
    const call = args as ManageLocationInput;
    const payload = (source: Record<string, any> = call) => omitKeys(source, ['action', 'confirm', 'preview_id']);

    if (mode === 'update_attributes') {
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_attributes',
        args,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business attributes without confirm=true after explicit user confirmation.',
        ctx,
        describe: async () => {
          const data = await readCurrentLocationOrThrow(client, call);
          const current = Array.isArray(data?.attributes) ? gbpCurrentAttributesFor(data.attributes, call.attributes) : [];
          return [
            mdSection('Current values', gbpAttributeLines(current, 'None of these attributes is set now.')),
            mdSection('Attributes to set', [gbpAttributeLines(call.attributes, 'No attributes were sent.'), '', mdKeyValue(locationRows(call))].join('\n')),
            'This replaces those attributes on the public Google Business profile. Other attributes are left as they are. Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessAttributes(payload());
          return formatGbpLocationUpdateOutcome('attributes', result);
        },
      });
    }

    if (mode === 'update_description') {
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_description',
        args,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business description without confirm=true after explicit user confirmation.',
        ctx,
        describe: async () => {
          const data = await readCurrentLocationOrThrow(client, call);
          const current = gbpTextValueLine(data?.profile?.description ?? data?.description, 'No description is saved now.');
          return [
            mdSection('Current description', current),
            mdSection('Description to set', [gbpTextValueLine(call.description, 'No description was sent.'), '', mdKeyValue(locationRows(call))].join('\n')),
            'This replaces the business description on the public Google Business profile (max 750 characters, no URLs or phone numbers). Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload());
          return formatGbpLocationUpdateOutcome('description', result);
        },
      });
    }

    if (mode === 'update_categories') {
      const explicitAdditional = hasExplicitAdditionalCategories(call.categories) && !call.categories?.carried_over_additional_categories;
      let currentData: Record<string, any> | null = null;
      let resolvedArgs: Record<string, any> = args;
      if (call.confirm !== true || !explicitAdditional) {
        if (call.confirm === true) assertPreviewTokenPresentForConfirm(call, ctx);
        currentData = await readCurrentLocationOrThrow(client, call);
        const resolved = resolveGbpCategoriesForWrite(call.categories, currentData.categories);
        resolvedArgs = {
          ...args,
          categories: {
            primary_category: resolved.primary_category,
            additional_categories: resolved.additional_categories,
            ...(resolved.explicit_additional_categories ? {} : { carried_over_additional_categories: true }),
          },
        };
      } else {
        const resolved = resolveGbpCategoriesForWrite(call.categories, null);
        resolvedArgs = {
          ...args,
          categories: {
            primary_category: resolved.primary_category,
            additional_categories: resolved.additional_categories,
          },
        };
      }
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_categories',
        args: resolvedArgs,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business categories without confirm=true after explicit user confirmation.',
        mismatchMessage: !explicitAdditional ? GBP_LIVE_LISTING_CHANGED_ERROR : undefined,
        ctx,
        describe: async () => {
          const data = currentData ?? (await readCurrentLocationOrThrow(client, call));
          const current = gbpCategoriesLines(data?.categories, 'No categories are saved now.');
          const proposed = gbpProposedCategoriesLines(call.categories, data?.categories);
          return [
            GBP_PRIMARY_CATEGORY_SUSPENSION_WARNING,
            mdSection('Current categories', current),
            mdSection('Categories to set', [proposed, '', mdKeyValue(locationRows(call))].join('\n')),
            'This replaces the primary and additional categories on the public Google Business profile (existing additional categories are carried over unless explicitly changed). Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload(resolvedArgs));
          return formatGbpLocationUpdateOutcome('categories', result);
        },
      });
    }

    if (mode === 'update_services') {
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_services',
        args,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business services without confirm=true after explicit user confirmation.',
        ctx,
        describe: async () => {
          const data = await readCurrentLocationOrThrow(client, call);
          const current = gbpServiceItemLines(data?.service_items, 'No services are saved now.');
          const clearingAll = Array.isArray(call.service_items) && call.service_items.length === 0;
          return [
            ...(clearingAll ? [GBP_CLEAR_SERVICES_WARNING] : []),
            mdSection('Current services', current),
            mdSection('Services to set', [gbpProposedServiceItemLines(call.service_items, 'No services were sent.'), '', mdKeyValue(locationRows(call))].join('\n')),
            'This replaces the entire service list on the public Google Business profile. Free-form service categories must belong to the location. Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload());
          return formatGbpLocationUpdateOutcome('services', result);
        },
      });
    }

    if (mode === 'update_title') {
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_title',
        args,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business title without confirm=true after explicit user confirmation.',
        ctx,
        describe: async () => {
          const data = await readCurrentLocationOrThrow(client, call);
          const current = gbpTextValueLine(data?.title, 'No business title is saved now.');
          return [
            GBP_TITLE_SUSPENSION_WARNING,
            mdSection('Current title', current),
            mdSection('Title to set', [gbpTextValueLine(call.title, 'No title was sent.'), '', mdKeyValue(locationRows(call))].join('\n')),
            'This changes the business name on the public Google Business profile. Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload());
          return formatGbpLocationUpdateOutcome('title', result);
        },
      });
    }

    if (mode === 'update_phones') {
      const explicitAdditional = hasExplicitAdditionalPhones(call.phone_numbers) && !call.phone_numbers?.carried_over_additional_phones;
      let currentData: Record<string, any> | null = null;
      let resolvedArgs: Record<string, any> = args;
      if (call.confirm !== true || !explicitAdditional) {
        if (call.confirm === true) assertPreviewTokenPresentForConfirm(call, ctx);
        currentData = await readCurrentLocationOrThrow(client, call);
        const resolved = resolveGbpPhoneNumbersForWrite(call.phone_numbers, currentData.phone_numbers);
        resolvedArgs = {
          ...args,
          phone_numbers: {
            primary_phone: resolved.primary_phone,
            additional_phones: resolved.additional_phones,
            ...(resolved.explicit_additional_phones ? {} : { carried_over_additional_phones: true }),
          },
        };
      } else {
        const resolved = resolveGbpPhoneNumbersForWrite(call.phone_numbers, null);
        resolvedArgs = {
          ...args,
          phone_numbers: {
            primary_phone: resolved.primary_phone,
            additional_phones: resolved.additional_phones,
          },
        };
      }
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_phones',
        args: resolvedArgs,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business phone numbers without confirm=true after explicit user confirmation.',
        mismatchMessage: !explicitAdditional ? GBP_LIVE_LISTING_CHANGED_ERROR : undefined,
        ctx,
        describe: async () => {
          const data = currentData ?? (await readCurrentLocationOrThrow(client, call));
          const current = gbpPhoneNumbersLines(data?.phone_numbers, 'No phone numbers are saved now.');
          const proposed = gbpProposedPhoneNumbersLines(call.phone_numbers, data?.phone_numbers);
          return [
            mdSection('Current phone numbers', current),
            mdSection('Phone numbers to set', [proposed, '', mdKeyValue(locationRows(call))].join('\n')),
            'This updates the phone numbers on the public Google Business profile (existing additional phones are carried over unless explicitly changed). Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload(resolvedArgs));
          return formatGbpLocationUpdateOutcome('phone numbers', result);
        },
      });
    }

    if (mode === 'update_website') {
      return previewThenConfirm({
        tool: 'manage_google_business_location',
        action: 'update_website',
        args,
        nonce: true,
        legacyRefusal: 'Refusing to change Google Business website without confirm=true after explicit user confirmation.',
        ctx,
        describe: async () => {
          const data = await readCurrentLocationOrThrow(client, call);
          const current = gbpTextValueLine(data?.website_uri, 'No website URL is saved now.');
          return [
            mdSection('Current website', current),
            mdSection('Website to set', [gbpTextValueLine(call.website_uri, 'No website URL was sent.'), '', mdKeyValue(locationRows(call))].join('\n')),
            'This updates the website URL on the public Google Business profile. Nothing is sent until you confirm.',
          ].join('\n\n');
        },
        run: async () => {
          const result = await client.updateGoogleBusinessLocation(payload());
          return formatGbpLocationUpdateOutcome('website', result);
        },
      });
    }

    return previewThenConfirm({
      tool: 'manage_google_business_location',
      action: 'update_hours',
      args,
      nonce: true,
      legacyRefusal: 'Refusing to change Google Business hours without confirm=true after explicit user confirmation.',
      ctx,
      describe: async () => {
        const data = await readCurrentLocationOrThrow(client, call);
        const current = Array.isArray(data?.regular_hours?.periods) ? data.regular_hours.periods : [];
        return [
          mdSection('Current regular hours', gbpPeriodLines(current, 'No regular hours are saved now.')),
          mdSection('Regular hours to set', [gbpPeriodLines(call.regular_hours?.periods, 'No opening periods were sent.'), '', GBP_CLOSED_DAYS_NOTE, '', mdKeyValue(locationRows(call))].join('\n')),
          'This replaces the regular opening hours on the public Google Business profile. Nothing is sent until you confirm.',
        ].join('\n\n');
      },
      run: async () => {
        const result = await client.updateGoogleBusinessHours(payload());
        return formatGbpLocationUpdateOutcome('hours', result);
      },
    });
  },
};

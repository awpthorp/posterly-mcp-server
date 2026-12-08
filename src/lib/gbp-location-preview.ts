/**
 * Preview and output text for Google Business location reads and edits,
 * shared by the hosted and npm MCP servers. Every write replaces a field
 * group on the public profile, so the preview shows what is on the listing
 * now next to what will be sent.
 */

export type GbpPreviewPeriod = {
  open_day?: unknown;
  open_time?: unknown;
  close_day?: unknown;
  close_time?: unknown;
};

export type GbpPreviewAttribute = {
  name?: unknown;
  value_type?: unknown;
  values?: unknown;
};

export const GBP_CLOSED_DAYS_NOTE = 'A day with no opening period shows as closed on Google.';

export const GBP_TITLE_SUSPENSION_WARNING =
  'Warning: Google may hold a business name change for review, and a wrong or keyword-stuffed name can get the listing suspended. If Google rejects this edit, posterly will not retry it automatically.';

export const GBP_PRIMARY_CATEGORY_SUSPENSION_WARNING =
  'Warning: Google may hold a primary category change for review, and a wrong primary category can get the listing suspended. If Google rejects this edit, posterly will not retry it automatically.';

export const GBP_CLEAR_SERVICES_WARNING =
  'Warning: Sending an empty service_items list clears all saved services from the public Google Business profile.';

export const GBP_LIVE_LISTING_CHANGED_ERROR =
  'The live Google Business listing changed since this preview was created (or the arguments do not match the preview), so nothing was changed. Call again without confirm to get a fresh preview.';

const GBP_PREVIEW_MAX_ADDITIONAL_CATEGORIES = 9;
const GBP_PREVIEW_MAX_ADDITIONAL_PHONES = 2;

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function gbpPeriodLines(periods: GbpPreviewPeriod[] | null | undefined, empty: string): string {
  const rows = Array.isArray(periods) ? periods : [];
  if (!rows.length) return empty;
  return rows
    .map((period) => `- ${String(period?.open_day ?? '?')} ${String(period?.open_time ?? '?')} to ${String(period?.close_day ?? '?')} ${String(period?.close_time ?? '?')}`)
    .join('\n');
}

export function gbpAttributeLines(attributes: GbpPreviewAttribute[] | null | undefined, empty: string): string {
  const rows = Array.isArray(attributes) ? attributes : [];
  if (!rows.length) return empty;
  return rows
    .map((attribute) => `- ${String(attribute?.name ?? '?')} (${String(attribute?.value_type ?? '?')}): ${Array.isArray(attribute?.values) ? attribute.values.join(', ') : ''}`)
    .join('\n');
}

/** The current values of only the attributes this edit names. */
export function gbpCurrentAttributesFor(
  current: GbpPreviewAttribute[] | null | undefined,
  requested: GbpPreviewAttribute[] | null | undefined,
): GbpPreviewAttribute[] {
  const names = new Set((Array.isArray(requested) ? requested : []).map((attribute) => String(attribute?.name ?? '')));
  return (Array.isArray(current) ? current : []).filter((attribute) => names.has(String(attribute?.name ?? '')));
}

export function gbpTextValueLine(value: unknown, empty: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  return empty;
}

function extractCategoryName(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (isRecord(item) && typeof item.name === 'string') return item.name.trim();
  return '';
}

function formatCategoryItem(item: unknown): string | null {
  if (typeof item === 'string' && item.trim()) return item.trim();
  if (isRecord(item)) {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const display = typeof item.display_name === 'string' && item.display_name.trim()
      ? item.display_name.trim()
      : typeof item.displayName === 'string' && item.displayName.trim()
        ? item.displayName.trim()
        : '';
    if (display && name) return `${display} (${name})`;
    if (name) return name;
    if (display) return display;
  }
  return null;
}

export function hasExplicitAdditionalCategories(requested: unknown): boolean {
  if (!isRecord(requested)) return false;
  const root = isRecord(requested.categories) ? requested.categories : requested;
  const hasKey =
    Object.prototype.hasOwnProperty.call(root, 'additional_categories') ||
    Object.prototype.hasOwnProperty.call(root, 'additionalCategories');
  const raw = root.additional_categories ?? root.additionalCategories;
  return hasKey && raw !== undefined;
}

export type ResolvedGbpCategoriesPreview = {
  primary_category: string;
  additional_categories: string[];
  carried_over_additional_categories: boolean;
  explicit_additional_categories: boolean;
  removed_additional_categories: string[];
  removed_additional_category_labels: string[];
  /** Label of the current primary category when this write replaces it (it is not kept as an additional category). */
  removed_primary_category_label: string | null;
};

export function resolveGbpCategoriesForWrite(
  requested: unknown,
  currentCategories: unknown,
): ResolvedGbpCategoriesPreview {
  const root = isRecord(requested)
    ? (isRecord(requested.categories) ? requested.categories : requested)
    : {};
  const primary = extractCategoryName(root.primary_category ?? root.primaryCategory);
  const explicitProvided = hasExplicitAdditionalCategories(requested);
  if (!primary) {
    throw new Error('primary_category is required (a category resource name such as categories/gcid:coffee_shop). Nothing was changed.');
  }

  const currentRoot = isRecord(currentCategories)
    ? (isRecord(currentCategories.categories) ? currentCategories.categories : currentCategories)
    : null;
  const currentAdditionalRaw = currentRoot && Array.isArray(currentRoot.additional_categories ?? currentRoot.additionalCategories)
    ? ((currentRoot.additional_categories ?? currentRoot.additionalCategories) as unknown[])
    : [];
  const currentPrimaryRaw = currentRoot ? (currentRoot.primary_category ?? currentRoot.primaryCategory) : null;
  const currentPrimaryName = extractCategoryName(currentPrimaryRaw);
  const currentPrimaryLabel = currentPrimaryName ? (formatCategoryItem(currentPrimaryRaw) || currentPrimaryName) : null;
  const currentAdditionalEntries = currentAdditionalRaw
    .map((item) => ({
      name: extractCategoryName(item),
      label: formatCategoryItem(item) || extractCategoryName(item),
    }))
    .filter((entry) => Boolean(entry.name));

  if (explicitProvided && Array.isArray(root.additional_categories ?? root.additionalCategories)) {
    const rawExplicit = (root.additional_categories ?? root.additionalCategories) as unknown[];
    if (rawExplicit.length > GBP_PREVIEW_MAX_ADDITIONAL_CATEGORIES) {
      throw new Error(`additional_categories can contain at most ${GBP_PREVIEW_MAX_ADDITIONAL_CATEGORIES} categories (got ${rawExplicit.length}). Nothing was changed.`);
    }
    const explicit = rawExplicit.map((item) => extractCategoryName(item));
    if (explicit.some((name) => !name)) {
      throw new Error('Each item in additional_categories must be a category resource name such as categories/gcid:coffee_shop. Nothing was changed.');
    }
    const kept = new Set<string>([primary, ...explicit]);
    const removedEntries = currentAdditionalEntries.filter((entry) => !kept.has(entry.name));
    const primaryRemoved = Boolean(currentPrimaryName) && !kept.has(currentPrimaryName);
    return {
      primary_category: primary,
      additional_categories: explicit,
      carried_over_additional_categories: Boolean(
        root.carried_over_additional_categories === true ||
          root.carriedOverAdditionalCategories === true,
      ),
      explicit_additional_categories: true,
      removed_additional_categories: removedEntries.map((entry) => entry.name),
      removed_additional_category_labels: removedEntries.map((entry) => entry.label),
      removed_primary_category_label: primaryRemoved ? currentPrimaryLabel : null,
    };
  }

  if (explicitProvided) {
    throw new Error('additional_categories must be a list of category resource names. Nothing was changed.');
  }

  const carried = currentAdditionalEntries
    .map((entry) => entry.name)
    .filter((name) => name !== primary)
    .slice(0, GBP_PREVIEW_MAX_ADDITIONAL_CATEGORIES);
  const primaryRemoved = Boolean(currentPrimaryName) && currentPrimaryName !== primary && !carried.includes(currentPrimaryName);

  return {
    primary_category: primary,
    additional_categories: carried,
    carried_over_additional_categories: carried.length > 0,
    explicit_additional_categories: false,
    removed_additional_categories: [],
    removed_additional_category_labels: [],
    removed_primary_category_label: primaryRemoved ? currentPrimaryLabel : null,
  };
}

export function gbpCategoriesLines(categories: unknown, empty: string): string {
  if (!isRecord(categories)) return empty;
  const root = isRecord(categories.categories) ? categories.categories : categories;
  const primary = formatCategoryItem(root.primary_category ?? root.primaryCategory);
  const additionalRaw = Array.isArray(root.additional_categories ?? root.additionalCategories)
    ? ((root.additional_categories ?? root.additionalCategories) as unknown[])
    : [];
  const additional = additionalRaw
    .map((item) => formatCategoryItem(item))
    .filter((item): item is string => Boolean(item));
  if (!primary && additional.length === 0) return empty;
  return [
    `- Primary category: ${primary || 'not set'}`,
    `- Additional categories: ${additional.length > 0 ? additional.join(', ') : 'none'}`,
  ].join('\n');
}

export function gbpProposedCategoriesLines(requested: unknown, currentCategories: unknown): string {
  const resolved = resolveGbpCategoriesForWrite(requested, currentCategories);
  const primary = resolved.primary_category || 'not set';
  const additionalText = resolved.additional_categories.length > 0 ? resolved.additional_categories.join(', ') : 'none';
  const lines = [
    `- Primary category: ${primary}`,
    resolved.explicit_additional_categories
      ? `- Additional categories: ${additionalText}`
      : `- Additional categories: ${resolved.additional_categories.length > 0 ? `${additionalText} (carried over from current listing)` : 'none'}`,
  ];
  const removed = [
    ...resolved.removed_additional_category_labels,
    ...(resolved.removed_primary_category_label ? [resolved.removed_primary_category_label] : []),
  ];
  if (removed.length > 0) {
    lines.push(`- Removed categories: ${removed.join(', ')}`);
  }
  return lines.join('\n');
}

export function gbpPhoneNumbersLines(phones: unknown, empty: string): string {
  if (!isRecord(phones)) return empty;
  const root = isRecord(phones.phone_numbers ?? phones.phoneNumbers)
    ? ((phones.phone_numbers ?? phones.phoneNumbers) as Record<string, any>)
    : phones;
  const primary = typeof (root.primary_phone ?? root.primaryPhone) === 'string'
    ? String(root.primary_phone ?? root.primaryPhone).trim()
    : '';
  const additionalRaw = Array.isArray(root.additional_phones ?? root.additionalPhones)
    ? ((root.additional_phones ?? root.additionalPhones) as unknown[])
    : [];
  const additional = additionalRaw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
  if (!primary && additional.length === 0) return empty;
  return [
    `- Primary phone: ${primary || 'not set'}`,
    `- Additional phones: ${additional.length > 0 ? additional.join(', ') : 'none'}`,
  ].join('\n');
}

export function hasExplicitAdditionalPhones(requested: unknown): boolean {
  if (!isRecord(requested)) return false;
  const root = isRecord(requested.phone_numbers ?? requested.phoneNumbers)
    ? ((requested.phone_numbers ?? requested.phoneNumbers) as Record<string, any>)
    : requested;
  const hasKey =
    Object.prototype.hasOwnProperty.call(root, 'additional_phones') ||
    Object.prototype.hasOwnProperty.call(root, 'additionalPhones');
  const raw = root.additional_phones ?? root.additionalPhones;
  return hasKey && raw !== undefined;
}

export type ResolvedGbpPhoneNumbersPreview = {
  primary_phone: string;
  additional_phones: string[];
  carried_over_additional_phones: boolean;
  explicit_additional_phones: boolean;
  removed_additional_phones: string[];
};

export function resolveGbpPhoneNumbersForWrite(
  requested: unknown,
  currentPhones: unknown,
): ResolvedGbpPhoneNumbersPreview {
  const root = isRecord(requested)
    ? (isRecord(requested.phone_numbers ?? requested.phoneNumbers)
        ? ((requested.phone_numbers ?? requested.phoneNumbers) as Record<string, any>)
        : requested)
    : {};
  const primary = typeof (root.primary_phone ?? root.primaryPhone) === 'string'
    ? String(root.primary_phone ?? root.primaryPhone).trim()
    : '';
  const explicitProvided = hasExplicitAdditionalPhones(requested);

  const currentRoot = isRecord(currentPhones)
    ? (isRecord(currentPhones.phone_numbers ?? currentPhones.phoneNumbers)
        ? ((currentPhones.phone_numbers ?? currentPhones.phoneNumbers) as Record<string, any>)
        : currentPhones)
    : null;
  const currentAdditional = currentRoot && Array.isArray(currentRoot.additional_phones ?? currentRoot.additionalPhones)
    ? ((currentRoot.additional_phones ?? currentRoot.additionalPhones) as unknown[])
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
    : [];

  if (explicitProvided && Array.isArray(root.additional_phones ?? root.additionalPhones)) {
    const rawAdditional = (root.additional_phones ?? root.additionalPhones) as unknown[];
    if (rawAdditional.length > GBP_PREVIEW_MAX_ADDITIONAL_PHONES) {
      throw new Error(`additional_phones can contain at most ${GBP_PREVIEW_MAX_ADDITIONAL_PHONES} phone numbers (got ${rawAdditional.length}). Nothing was changed.`);
    }
    if (rawAdditional.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new Error('Each item in additional_phones must be a non-empty phone number string. Nothing was changed.');
    }
    const additional = (rawAdditional as string[]).map((item) => item.trim());
    const keptDigits = new Set<string>([
      primary.replace(/\D/g, ''),
      ...additional.map((phone) => phone.replace(/\D/g, '')),
    ]);
    const removed = currentAdditional.filter((phone) => !keptDigits.has(phone.replace(/\D/g, '')));
    return {
      primary_phone: primary,
      additional_phones: additional,
      carried_over_additional_phones: Boolean(
        root.carried_over_additional_phones === true ||
          root.carriedOverAdditionalPhones === true,
      ),
      explicit_additional_phones: true,
      removed_additional_phones: removed,
    };
  }

  if (explicitProvided) {
    throw new Error('additional_phones must be a list of phone numbers. Nothing was changed.');
  }

  const primaryDigits = primary.replace(/\D/g, '');
  const carried = currentAdditional
    .filter((phone) => phone.replace(/\D/g, '') !== primaryDigits)
    .slice(0, GBP_PREVIEW_MAX_ADDITIONAL_PHONES);

  return {
    primary_phone: primary,
    additional_phones: carried,
    carried_over_additional_phones: carried.length > 0,
    explicit_additional_phones: false,
    removed_additional_phones: [],
  };
}

export function gbpProposedPhoneNumbersLines(requested: unknown, currentPhones: unknown): string {
  const resolved = resolveGbpPhoneNumbersForWrite(requested, currentPhones);
  const primary = resolved.primary_phone || 'not set';
  if (!resolved.explicit_additional_phones) {
    return [
      `- Primary phone: ${primary}`,
      `- Additional phones: ${resolved.additional_phones.length > 0 ? `${resolved.additional_phones.join(', ')} (carried over from current listing)` : 'none'}`,
    ].join('\n');
  }
  const lines = [
    `- Primary phone: ${primary}`,
    `- Additional phones: ${resolved.additional_phones.length > 0 ? resolved.additional_phones.join(', ') : 'none'}`,
  ];
  if (resolved.removed_additional_phones.length > 0) {
    lines.push(`- Removed phones: ${resolved.removed_additional_phones.join(', ')}`);
  }
  return lines.join('\n');
}

function formatMoney(price: unknown): string | null {
  if (!isRecord(price)) return null;
  const currency = typeof (price.currency_code ?? price.currencyCode) === 'string'
    ? String(price.currency_code ?? price.currencyCode).trim().toUpperCase()
    : '';
  if (!currency) return null;
  const units = price.units !== undefined && price.units !== null ? String(price.units) : '0';
  const nanos = typeof price.nanos === 'number' && price.nanos > 0
    ? `.${String(Math.round(price.nanos / 10_000_000)).padStart(2, '0')}`
    : '';
  return `${currency} ${units}${nanos}`;
}

export function gbpServiceItemLines(items: unknown, empty: string): string {
  const list = Array.isArray(items)
    ? items
    : isRecord(items) && Array.isArray(items.service_items ?? items.serviceItems)
      ? ((items.service_items ?? items.serviceItems) as unknown[])
      : [];
  if (!list.length) return empty;
  return list
    .map((raw) => {
      if (!isRecord(raw)) return '- ?';
      const priceText = formatMoney(raw.price);
      const priceSuffix = priceText ? ` [${priceText}]` : '';
      const structured = isRecord(raw.structured_service_item ?? raw.structuredServiceItem)
        ? ((raw.structured_service_item ?? raw.structuredServiceItem) as Record<string, any>)
        : null;
      if (structured) {
        const id = String(structured.service_type_id ?? structured.serviceTypeId ?? '?');
        const desc = typeof structured.description === 'string' && structured.description.trim()
          ? ` (${structured.description.trim()})`
          : '';
        return `- Structured: ${id}${desc}${priceSuffix}`;
      }
      const freeForm = isRecord(raw.free_form_service_item ?? raw.freeFormServiceItem)
        ? ((raw.free_form_service_item ?? raw.freeFormServiceItem) as Record<string, any>)
        : null;
      if (freeForm) {
        const category = String(freeForm.category ?? '?');
        const label = isRecord(freeForm.label) ? freeForm.label : freeForm;
        const name = String(label.display_name ?? label.displayName ?? '?');
        const desc = typeof label.description === 'string' && label.description.trim()
          ? ` - ${label.description.trim()}`
          : '';
        return `- Free-form: ${name} (${category})${desc}${priceSuffix}`;
      }
      return '- ?';
    })
    .join('\n');
}

export function gbpProposedServiceItemLines(items: unknown, empty: string): string {
  const list = Array.isArray(items)
    ? items
    : isRecord(items) && Array.isArray(items.service_items ?? items.serviceItems)
      ? ((items.service_items ?? items.serviceItems) as unknown[])
      : null;
  if (list && list.length === 0) {
    return 'Empty list (clears all saved services from the listing).';
  }
  return gbpServiceItemLines(items, empty);
}

export function formatGbpLocationProfile(result: Record<string, any>): string {
  if (result?.enabled !== true) {
    return 'Google Business location edits are switched off. Nothing was read from Google.';
  }
  const periods = Array.isArray(result.regular_hours?.periods) ? result.regular_hours.periods : [];
  const attributes = Array.isArray(result.attributes) ? result.attributes : [];
  const description = typeof result.profile?.description === 'string'
    ? result.profile.description
    : typeof result.description === 'string'
      ? result.description
      : '';
  const pendingNote = result.has_pending_edits === true || result.review_status === 'pending Google review'
    ? 'pending Google review'
    : 'none';

  return [
    '## Google Business location',
    [
      '### Location',
      [
        result.account_id != null ? `- **Account ID**: \`${result.account_id}\`` : '',
        result.location ? `- **Location**: \`${String(result.location)}\`` : '',
        result.title ? `- **Title**: ${String(result.title)}` : '- **Title**: Not set.',
        result.website_uri ? `- **Website**: ${String(result.website_uri)}` : '- **Website**: Not set.',
        `- **Pending edits**: ${pendingNote}`,
        result.google_updated_check === 'failed'
          ? '- **Google-suggested updates**: could not be checked right now. The rest of this profile is current. Retry with include_google_updated to see the Google error.'
          : '',
      ].filter(Boolean).join('\n'),
    ].join('\n'),
    ['### Description', description ? description : 'No description saved.'].join('\n'),
    ['### Categories', gbpCategoriesLines(result.categories, 'No categories saved.')].join('\n'),
    ['### Phone numbers', gbpPhoneNumbersLines(result.phone_numbers, 'No phone numbers saved.')].join('\n'),
    ['### Services', gbpServiceItemLines(result.service_items, 'No services saved.')].join('\n'),
    [
      '### Regular hours',
      periods.length
        ? periods
            .map((period: { open_day?: string; open_time?: string; close_day?: string; close_time?: string }) =>
              `- ${period.open_day} ${period.open_time} to ${period.close_day} ${period.close_time}`)
            .join('\n')
        : 'No regular hours saved.',
    ].join('\n'),
    [
      '### Attributes',
      attributes.length
        ? attributes
            .map((attribute: { name?: string; value_type?: string; values?: unknown[] }) =>
              `- ${attribute.name} (${attribute.value_type}): ${(attribute.values || []).join(', ')}`)
            .join('\n')
        : 'No attributes saved.',
    ].join('\n'),
  ].join('\n\n');
}

export function formatGbpCategoryCatalog(result: Record<string, any>): string {
  if (result?.enabled !== true) {
    return 'Google Business location edits are switched off. Nothing was read from Google.';
  }
  const categories = Array.isArray(result.categories) ? result.categories : [];
  const metaLines = [
    result.region_code ? `- **Region**: \`${result.region_code}\`` : '',
    result.language_code ? `- **Language**: \`${result.language_code}\`` : '',
    result.view ? `- **View**: \`${result.view}\`` : '',
    result.prefix ? `- **Prefix**: \`${result.prefix}\`` : '',
    result.total_size != null ? `- **Total**: ${result.total_size}` : '',
    result.next_page_token ? `- **Next page token**: \`${result.next_page_token}\`` : '',
  ].filter(Boolean);

  const listText = categories.length
    ? categories
        .map((cat: Record<string, any>) => {
          const display = cat.display_name || cat.displayName || cat.name;
          const serviceCount = Array.isArray(cat.service_types) ? cat.service_types.length : 0;
          const extra = serviceCount > 0 ? ` (${serviceCount} structured service types)` : '';
          return `- **${display}** (\`${cat.name}\`)${extra}`;
        })
        .join('\n')
    : 'No matching Google Business categories found.';

  return [
    '## Google Business categories',
    ['### Query', metaLines.join('\n')].join('\n'),
    ['### Categories', listText].join('\n'),
  ].join('\n\n');
}

export function formatGbpLocationUpdateOutcome(
  fieldLabel: string,
  result: Record<string, any> | null | undefined,
): string {
  if (!result?.success) {
    return result?.error || `Google Business ${fieldLabel} was not updated.`;
  }
  const pending = result.has_pending_edits === true || result.review_status === 'pending Google review';
  return pending
    ? `Google Business ${fieldLabel} updated (pending Google review).`
    : `Google Business ${fieldLabel} updated.`;
}

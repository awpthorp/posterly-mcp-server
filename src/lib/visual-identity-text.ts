/**
 * Renders a brand's saved Visual identity (the `visual_identity` object on
 * GET /api/v1/brands/:id/profile) for list_brands view=profile. Shared by
 * the npm stdio server and the hosted /api/mcp server so both say the same
 * thing.
 *
 * The section ends with the object itself as a JSON block: an agent making
 * branded media needs the hex values and logo URLs, not a summary. Nothing
 * here invents a value. A role the API reports as null is shown as "not set"
 * and listed under what to ask the user for. A value the API lists under
 * `unconfirmed` is only what posterly derived from the brand profile, so it
 * is shown as a starting suggestion to confirm with the user, never as an
 * exact brand value.
 */

const COLOR_ROLE_ORDER = ['bg_a', 'bg_b', 'text_on_a', 'text_on_b', 'accent', 'highlight'] as const;

const COLOR_ROLE_LABELS: Record<string, string> = {
  bg_a: 'Background A',
  bg_b: 'Background B',
  text_on_a: 'Text on A',
  text_on_b: 'Text on B',
  accent: 'Accent',
  highlight: 'Highlight',
};

function cell(value: unknown): string {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

const SUGGESTION_NOTE = 'starting suggestion, confirm with the user';

function fontText(value: any, unconfirmed = false): string {
  if (!value || typeof value !== 'object' || !value.family) return 'not set';
  const base = `${value.family} (${value.category || 'font'}, id \`${value.id}\`)`;
  return unconfirmed ? `${base} - ${SUGGESTION_NOTE}` : base;
}

function sourceText(source: unknown): string {
  if (source === 'brand_kit') return 'saved Visual identity';
  if (source === 'brand_profile') return 'brand profile only (the Visual identity editor has not been saved)';
  return 'nothing saved';
}

export function formatVisualIdentitySection(identity: any): string {
  if (!identity || typeof identity !== 'object') return '';

  if (!identity.configured) {
    return [
      '## Visual identity',
      'No colours, fonts or logo are saved for this brand. Ask the user for them, or have them fill in Visual identity on the brand page in posterly. Do not guess brand colours.',
    ].join('\n\n');
  }

  const colors = identity.colors && typeof identity.colors === 'object' ? identity.colors : {};
  const roles = identity.color_roles && typeof identity.color_roles === 'object' ? identity.color_roles : {};
  const unconfirmed: string[] = Array.isArray(identity.unconfirmed)
    ? identity.unconfirmed.filter((entry: unknown): entry is string => typeof entry === 'string')
    : [];
  const colorRows = COLOR_ROLE_ORDER.map((role) => {
    const hex = typeof colors[role] === 'string' ? colors[role] : null;
    const hexCell = hex ? `\`${hex}\`${unconfirmed.includes(`colors.${role}`) ? ` (${SUGGESTION_NOTE})` : ''}` : 'not set';
    return `| ${COLOR_ROLE_LABELS[role]} | \`${role}\` | ${hexCell} | ${cell(roles[role] || '')} |`;
  });

  const profileColors = identity.profile_colors && typeof identity.profile_colors === 'object' ? identity.profile_colors : {};
  // A flat profile colour that just mirrors an unconfirmed kit role (a kit save
  // writes bg_a, bg_b and accent back to the profile) is still a suggestion.
  const profileKitRole = { primary_color: 'bg_a', secondary_color: 'bg_b', accent_color: 'accent' } as const;
  const profileColorText = (['primary_color', 'secondary_color', 'accent_color'] as const)
    .filter((key) => typeof profileColors[key] === 'string')
    .map((key) => {
      const role = profileKitRole[key];
      const mirrorsSuggestion = unconfirmed.includes(`colors.${role}`) && colors[role] === profileColors[key];
      return `${key.replace('_color', '')} \`${profileColors[key]}\`${mirrorsSuggestion ? ` (${SUGGESTION_NOTE})` : ''}`;
    })
    .join(', ');

  const typography = identity.typography && typeof identity.typography === 'object' ? identity.typography : {};
  const logos = identity.logos && typeof identity.logos === 'object' ? identity.logos : {};
  const missing = Array.isArray(identity.missing) ? identity.missing : [];

  const lines = [
    `- Source: ${sourceText(identity.source)}`,
    `- Heading font: ${fontText(typography.heading_font, unconfirmed.includes('typography.heading_font'))}`,
    `- Body font: ${fontText(typography.body_font, unconfirmed.includes('typography.body_font'))}`,
    typography.font_style ? `- Font style: ${cell(typography.font_style)}` : '',
    identity.visual_style ? `- Visual style: ${cell(identity.visual_style)}` : '',
    profileColorText ? `- Brand profile colours: ${profileColorText}` : '',
    `- Logo (for light backgrounds): ${logos.dark || 'not set'}`,
    `- Logo (for dark backgrounds): ${logos.light || 'not set'}`,
    identity.updated_at ? `- Last updated: ${identity.updated_at}` : '',
    missing.length ? `- Not saved: ${missing.join(', ')}` : '',
  ].filter(Boolean);

  const guidance = unconfirmed.length
    ? `Use these exact values for branded media, except the ones marked "${SUGGESTION_NOTE}": those are only what posterly derived from the brand profile, so ask the user to confirm or change them before relying on them. Do not substitute other colours or fonts for confirmed values, and use the logo files at these URLs rather than redrawing the logo.`
    : 'Use these exact values for branded media. Do not substitute other colours or fonts, and use the logo files at these URLs rather than redrawing the logo.';

  // color_roles is the same constant description of each role for every
  // brand and the table above already shows it, so the JSON block omits it.
  const { color_roles: _colorRoles, ...identityForJson } = identity;

  return [
    '## Visual identity',
    guidance,
    ['| Role | Key | Hex | Use |', '| --- | --- | --- | --- |', ...colorRows].join('\n'),
    lines.join('\n'),
    ['```json', JSON.stringify(identityForJson, null, 2), '```'].join('\n'),
  ].join('\n\n');
}

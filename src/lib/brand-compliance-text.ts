/**
 * Renders the advisory `brand_compliance` block from a validate_post dry run
 * (POST /api/v1/posts with dry_run and brand_compliance). Shared by the npm
 * stdio server and the hosted /api/mcp server.
 *
 * Brand compliance never blocks a post and never rewrites the caption: the
 * text says so, so an agent shows the warnings to the user rather than
 * silently editing approved copy.
 */

export function formatBrandComplianceSection(result: any): string {
  if (!result || typeof result !== 'object') return '';

  const brand = result.brand_name ? `${result.brand_name}${result.brand_id ? ` (\`${result.brand_id}\`)` : ''}` : result.brand_id ? `\`${result.brand_id}\`` : 'no brand';
  const notChecked = Array.isArray(result.not_checked) && result.not_checked.length
    ? `Not checked automatically (review these yourself against list_brands view=profile): ${result.not_checked.join(', ')}.`
    : '';

  if (result.status === 'not_checked') {
    return ['## Brand compliance: not checked', result.reason || 'No brand rules could be checked.', notChecked].filter(Boolean).join('\n\n');
  }

  const issues = Array.isArray(result.issues) ? result.issues : [];
  const checks = Array.isArray(result.checks_run) ? result.checks_run.join(', ') : '';
  const header = result.status === 'warnings'
    ? `## Brand compliance: ${issues.length} warning${issues.length === 1 ? '' : 's'}`
    : '## Brand compliance: no issues found';

  return [
    header,
    `Brand: ${brand}. Checks run: ${checks || 'none'}. These are advisory and do not block publishing.`,
    issues.length
      ? issues.map((issue: any) => `- ${issue.rule} (${issue.severity}): ${issue.message}`).join('\n')
      : '',
    issues.length ? 'Show these to the user. Do not change an approved caption without their agreement.' : '',
    notChecked,
  ].filter(Boolean).join('\n\n');
}

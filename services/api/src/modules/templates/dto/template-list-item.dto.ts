/**
 * TemplateListItem DTO — shape of each item returned by GET /api/projects/:id/templates.
 *
 * html and text are compiled on request via MjmlCompilerService — never persisted.
 */

export interface TemplateVersionPreview {
  html: string;
  text: string;
}

export interface TemplateListItemDto {
  id: string;
  name: string;
  isDefault: boolean;
  brandSnapshot: Record<string, unknown>;
  slotDefaults: Record<string, unknown>;
  latestVersion: TemplateVersionPreview;
}

/**
 * TemplatePreview DTO — shape returned by GET /api/projects/:id/templates/:templateId/preview.
 *
 * html and text are compiled on request via MjmlCompilerService — never persisted.
 */

export interface TemplatePreviewDto {
  html: string;
  text: string;
}

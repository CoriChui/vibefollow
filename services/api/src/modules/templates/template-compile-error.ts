/**
 * TemplateCompileError — thrown by MjmlCompilerService.compile() when the
 * MJML skeleton cannot be resolved or the compiled output fails validation.
 *
 * FAIL-CLOSED: this error MUST be thrown synchronously before any DB write or
 * prisma.$transaction() call in the consumer (mirrors EmailRendererError).
 */

export class TemplateCompileError extends Error {
  constructor(
    public readonly code:
      | 'skeleton_not_found'
      | 'mjml_validation_failed'
      | 'skeleton_name_unparseable'
      | 'no_default_template'
      | 'unresolvable_cta_url',
    public readonly detail?: unknown,
  ) {
    super(`Template compile error: ${code}`);
    this.name = 'TemplateCompileError';
  }
}

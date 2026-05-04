/**
 * Ambient type declaration for mjml 4.x.
 * mjml 4 ships no bundled .d.ts; @types/mjml targets v5 (incompatible API).
 * This minimal declaration covers the subset used by MjmlCompilerService.
 */

declare module 'mjml' {
  export interface MjmlError {
    line: number;
    message: string;
    tagName: string;
    formattedMessage: string;
  }

  export interface MjmlOptions {
    validationLevel?: 'strict' | 'soft' | 'skip';
    minify?: boolean;
    keepComments?: boolean;
    fonts?: Record<string, string>;
    beautify?: boolean;
    filePath?: string;
  }

  export interface MjmlResult {
    html: string;
    errors: MjmlError[];
  }

  export default function mjml2html(input: string, options?: MjmlOptions): MjmlResult;
}

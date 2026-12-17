import mammoth from 'mammoth';
// Import the library entry directly: pdf-parse's index.js runs a debug
// routine that reads a test file when loaded as the main module.
// @ts-expect-error - no types for the internal path
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

export const SUPPORTED_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'csv', 'html', 'htm', 'json'];

export async function extractText(buffer: Buffer, fileName: string): Promise<string> {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'pdf': {
      const out = await pdfParse(buffer);
      return String(out.text ?? '');
    }
    case 'docx': {
      const out = await mammoth.extractRawText({ buffer });
      return out.value;
    }
    case 'html':
    case 'htm':
      return htmlToText(buffer.toString('utf8'));
    case 'txt':
    case 'md':
    case 'csv':
    case 'json':
      return buffer.toString('utf8');
    default:
      throw new Error(`Unsupported file type ".${ext}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
  }
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function htmlTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ?? html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const t = m ? decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  return t || null;
}

/**
 * Readable text from an HTML page. Drops scripts, styles and site chrome
 * (nav, header, footer, forms); uses <main>/<article> when the page has one.
 */
export function htmlToText(html: string): string {
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ');
  const main = body.match(/<main[\s>][\s\S]*?<\/main>/i) ?? body.match(/<article[\s>][\s\S]*?<\/article>/i);
  if (main && main[0].replace(/<[^>]+>/g, '').trim().length > 200) body = main[0];
  else body = body.replace(/<(nav|header|footer|form|aside)[\s>][\s\S]*?<\/\1>/gi, ' ');
  return decodeEntities(
    body
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[\s>]/gi, '\n- $&')
      .replace(/<\/(p|div|section|h[1-6]|li|tr|table|ul|ol|blockquote|pre)>/gi, '\n')
      .replace(/<(td|th)[\s>]/gi, ' | $&')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([.,;:!?)\]])/g, '$1')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

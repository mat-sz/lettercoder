import { decodeBase64Bytes } from './base64.js';
import { decodeQuotedPrintableBytes } from './qp.js';
import { decodeText } from './text.js';

export function decodeBase64(input: string, encoding?: undefined): Uint8Array;
export function decodeBase64(input: string, encoding: string): string;
export function decodeBase64(
  input: string,
  encoding?: string
): Uint8Array | string;
export function decodeBase64(input: string, encoding?: string) {
  const bytes = decodeBase64Bytes(input);
  return encoding === undefined ? bytes : decodeText(bytes, encoding);
}

/**
 * Decodes Quoted-Printable (RFC 2045) strings.
 * @param input
 * @param encoding Omit or pass undefined to return a Uint8Array.
 * @throws RangeError for an empty or unsupported encoding label.
 */
export function decodeQuotedPrintable(
  input: string,
  encoding?: undefined
): Uint8Array;
export function decodeQuotedPrintable(input: string, encoding: string): string;
export function decodeQuotedPrintable(
  input: string,
  encoding?: string | undefined
): string | Uint8Array;
export function decodeQuotedPrintable(input: string, encoding?: string) {
  const bytes = decodeQuotedPrintableBytes(input);
  if (encoding !== undefined) {
    return decodeText(bytes, encoding);
  }
  // A small byte result should not retain the entire input-sized buffer.
  return bytes.length === bytes.buffer.byteLength ? bytes : bytes.slice();
}

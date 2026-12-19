import { decodeText } from './text.js';

const CHAR_SPACE = 0x20;
const CHAR_TAB = 0x09;
const CHAR_CR = 0x0d;
const CHAR_LF = 0x0a;
const CHAR_EQUALS = 0x3d;
const CHAR_UNDERSCORE = 0x5f;

function hexDigit(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

export function decodeQAndQP(
  input: string,
  encoding?: undefined,
  isQ?: boolean
): Uint8Array;
export function decodeQAndQP(
  input: string,
  encoding: string,
  isQ?: boolean
): string;
export function decodeQAndQP(
  input: string,
  encoding?: string | undefined,
  isQ?: boolean
): string | Uint8Array;
export function decodeQAndQP(
  input: string,
  encoding?: string,
  isQ = false
): string | Uint8Array {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  let contentEnd = 0;
  let pendingEquals = false;

  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code === CHAR_CR) continue;

    // Literal spaces and tabs are padding only if the line ends here.
    if (code === CHAR_SPACE || code === CHAR_TAB) {
      bytes[written++] = code;
      continue;
    }

    if (code === CHAR_LF) {
      // Only a literal '=' can mark a soft break, never an encoded '=3D'.
      written = contentEnd;
      if (pendingEquals) {
        written--;
      } else {
        bytes[written++] = CHAR_LF;
      }
      pendingEquals = false;
    } else {
      pendingEquals = code === CHAR_EQUALS;
      if (pendingEquals) {
        const high = hexDigit(input.charCodeAt(i + 1));
        const low = hexDigit(input.charCodeAt(i + 2));
        if (high !== -1 && low !== -1) {
          code = (high << 4) | low;
          pendingEquals = false;
          i += 2;
        }
      } else if (isQ && code === CHAR_UNDERSCORE) {
        code = CHAR_SPACE;
      }
      bytes[written++] = code;
    }
    contentEnd = written;
  }

  if (encoding !== undefined) {
    return decodeText(bytes.subarray(0, contentEnd), encoding);
  }
  return contentEnd === bytes.length ? bytes : bytes.slice(0, contentEnd);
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
  return decodeQAndQP(input, encoding, false);
}

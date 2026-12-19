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

function hexByte(input: string, offset: number): number {
  const high = hexDigit(input.charCodeAt(offset));
  const low = hexDigit(input.charCodeAt(offset + 1));
  return high === -1 || low === -1 ? -1 : (high << 4) | low;
}

/** Decode a validated RFC 2047 Q payload. Only literal underscores mean spaces. */
export function decodeQBytes(input: string): Uint8Array {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === CHAR_EQUALS) {
      bytes[written++] = hexByte(input, i + 1);
      i += 2;
    } else {
      bytes[written++] = code === CHAR_UNDERSCORE ? CHAR_SPACE : code;
    }
  }
  return written === bytes.length ? bytes : bytes.subarray(0, written);
}

function decodeQuotedPrintableBytes(input: string): Uint8Array {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  let contentEnd = 0;
  let pendingEquals = false;

  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);

    // Literal spaces and tabs are padding only if the line ends here.
    if (code === CHAR_SPACE || code === CHAR_TAB) {
      bytes[written++] = code;
      continue;
    }

    const crlf = code === CHAR_CR && input.charCodeAt(i + 1) === CHAR_LF;
    if (crlf || code === CHAR_LF) {
      if (crlf) i++;
      // Only a literal '=' can mark a soft break, never an encoded '=3D'.
      written = contentEnd;
      if (pendingEquals) {
        written--;
      } else {
        if (crlf) bytes[written++] = CHAR_CR;
        bytes[written++] = CHAR_LF;
      }
      pendingEquals = false;
    } else {
      pendingEquals = code === CHAR_EQUALS;
      if (pendingEquals) {
        const byte = hexByte(input, i + 1);
        if (byte !== -1) {
          code = byte;
          pendingEquals = false;
          i += 2;
        }
      }
      bytes[written++] = code;
    }
    contentEnd = written;
  }

  // Without a following line break a pending '=' is literal content.
  return contentEnd === bytes.length ? bytes : bytes.subarray(0, contentEnd);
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

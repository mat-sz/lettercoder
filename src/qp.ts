import { codeAt, type LettercoderInput } from './input.js';

const CHAR_SPACE = 0x20;
const CHAR_TAB = 0x09;
const CHAR_CR = 0x0d;
const CHAR_LF = 0x0a;
const CHAR_EQUALS = 0x3d;
const CHAR_UNDERSCORE = 0x5f;

const HEX_DIGITS = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i++) HEX_DIGITS[0x30 + i] = i;
for (let i = 0; i < 6; i++) {
  HEX_DIGITS[0x41 + i] = 10 + i;
  HEX_DIGITS[0x61 + i] = 10 + i;
}

function hexByte(input: LettercoderInput, offset: number): number {
  const high = HEX_DIGITS[codeAt(input, offset)];
  const low = HEX_DIGITS[codeAt(input, offset + 1)];
  // Missing or non-ASCII digits fall outside the table and fail these checks.
  return high >= 0 && low >= 0 ? (high << 4) | low : -1;
}

/** Decode a validated RFC 2047 Q payload. Only literal underscores mean spaces. */
export function decodeQBytes(input: string): Uint8Array {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === CHAR_EQUALS) {
      bytes[written++] = hexByte(input, i + 1);
      i += 2;
    } else {
      bytes[written++] = code === CHAR_UNDERSCORE ? CHAR_SPACE : code;
    }
  }
  return written === bytes.length ? bytes : bytes.subarray(0, written);
}

export function decodeQuotedPrintableBytes(
  input: LettercoderInput
): Uint8Array {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  let contentEnd = 0;
  let pendingEquals = false;

  for (let i = 0; i < input.length; i++) {
    let code = codeAt(input, i);

    // Literal spaces and tabs are padding only if the line ends here.
    if (code === CHAR_SPACE || code === CHAR_TAB) {
      bytes[written++] = code;
      continue;
    }

    const crlf = code === CHAR_CR && codeAt(input, i + 1) === CHAR_LF;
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

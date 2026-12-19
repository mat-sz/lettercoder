import { codeAt, type LettercoderInput } from './input.js';
import { bodyDecoder, type BodyDecoder } from './stream.js';

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const digits = new Int8Array(256).fill(-1);
for (let i = 0; i < alphabet.length; i++) digits[alphabet.charCodeAt(i)] = i;
digits[45] = 62; // URL-safe '-'
digits[95] = 63; // URL-safe '_'

function isWhitespace(code: number) {
  return code === 32 || (code >= 9 && code <= 13);
}

function countDigits(input: LettercoderInput) {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === 61) break;
    if (!isWhitespace(code)) count++;
  }
  return count;
}

/** Size estimate for a valid Base64 body. Does not validate the input. */
export function base64DecodedLength(input: LettercoderInput): number {
  return Math.floor((countDigits(input) * 3) / 4);
}

function hasZeroPadBits(value: number, bits: number) {
  return (value & ((1 << bits) - 1)) === 0;
}

/** Encoded words have a narrower alphabet and cannot contain whitespace. */
export function isBase64Word(value: string): boolean {
  if (value.length % 4 !== 0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value))
    return false;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return hasZeroPadBits(
    digits[value.charCodeAt(value.length - 1 - padding)],
    padding * 2
  );
}

class Base64State {
  private pending = 0;
  private bits = 0;
  private padding = 0;

  decode(input: LettercoderInput, final: boolean): Uint8Array<ArrayBuffer> {
    let { pending, bits, padding } = this;
    const output = new Uint8Array(
      Math.floor((countDigits(input) * 6 + bits) / 8)
    );
    let written = 0;
    for (let i = 0; i < input.length; i++) {
      const code = codeAt(input, i);
      if (isWhitespace(code)) continue;
      if (code === 61) {
        // Two or three final digits leave four or two unused bits.
        padding++;
        if (
          (bits !== 2 && bits !== 4) ||
          padding * 2 > bits ||
          !hasZeroPadBits(pending, bits)
        )
          throw new SyntaxError('Invalid Base64 padding');
        continue;
      }
      const digit = digits[code];
      if (padding || code > 127 || digit < 0)
        throw new SyntaxError('Invalid Base64 body');
      pending = (pending << 6) | digit;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        output[written++] = pending >> bits;
      }
    }
    if (final && bits !== padding * 2)
      throw new SyntaxError('Invalid Base64 padding');
    this.pending = pending;
    this.bits = bits;
    this.padding = padding;
    return output;
  }
}

export function createBase64Decoder(): BodyDecoder {
  return bodyDecoder(new Base64State());
}

export function decodeBase64Bytes(
  raw: LettercoderInput
): Uint8Array<ArrayBuffer> {
  if (
    typeof raw === 'string' &&
    'fromBase64' in Uint8Array &&
    typeof Uint8Array.fromBase64 === 'function'
  ) {
    try {
      return Uint8Array.fromBase64(raw, { lastChunkHandling: 'strict' });
    } catch (error) {
      // The native standard alphabet excludes URL-safe body data.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return new Base64State().decode(raw, true);
}

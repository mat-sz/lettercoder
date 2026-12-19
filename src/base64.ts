import {
  decodedLimit,
  encodedLimit,
  DecodeLimitError,
  decodeMode,
  type DecodeMode,
  type DecodeOptions,
  type BodyDecodeOptions,
} from './policy.js';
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

function countDigits(
  input: LettercoderInput,
  permissive: boolean,
  maximum?: number,
  maxDigits = Infinity
) {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === 61) break;
    if (!(digits[code] >= 0)) {
      if (permissive || isWhitespace(code)) continue;
      // The public length estimator does not validate. During decoding,
      // reject invalid input before charging any subsequent digits.
      if (maximum !== undefined) throw new SyntaxError('Invalid Base64 body');
    }
    if (++count > maxDigits && maximum !== undefined)
      throw new DecodeLimitError(maximum);
  }
  return count;
}

/** Size estimate for a valid Base64 body. Does not validate the input. */
export function base64DecodedLength(
  input: LettercoderInput,
  options?: DecodeOptions
): number {
  const count = countDigits(input, decodeMode(options) === 'permissive');
  return Math.floor((count * 3) / 4);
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
  private readonly permissive: boolean;

  constructor(
    mode: DecodeMode,
    private readonly maximum = Infinity
  ) {
    this.permissive = mode === 'permissive';
  }

  private emitted = 0;
  private pending = 0;
  private bits = 0;
  private padding = 0;
  private sawNoise = false;
  private sawDigit = false;

  decode(input: LettercoderInput, final: boolean): Uint8Array<ArrayBuffer> {
    let { pending, bits, padding } = this;
    // Include residual bits from the previous write. Stop at the first
    // digit that would complete one byte beyond the budget.
    const availableBits = (this.maximum - this.emitted) * 8 + 7 - bits;
    // Once padding starts, only its suffix and ignored characters are
    // possible. Validate them in order without reserving any more bytes.
    const count = padding
      ? 0
      : countDigits(
          input,
          this.permissive,
          this.maximum,
          Math.floor(availableBits / 6)
        );
    const output = new Uint8Array(Math.floor((count * 6 + bits) / 8));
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
      if (code > 127 || digit < 0) {
        if (this.permissive) {
          this.sawNoise = true;
          continue;
        }
        throw new SyntaxError('Invalid Base64 body');
      }
      if (padding) throw new SyntaxError('Base64 data after padding');
      pending = (pending << 6) | digit;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        output[written++] = pending >> bits;
      }
    }
    if (written || bits) this.sawDigit = true;
    if (final && this.sawNoise && !this.sawDigit)
      throw new SyntaxError('Base64 body contains no digits');
    if (final && bits !== padding * 2) {
      // Only a completely omitted suffix can be recovered. A single
      // leftover digit has no byte representation in either mode.
      if (
        !this.permissive ||
        padding ||
        bits === 6 ||
        !hasZeroPadBits(pending, bits)
      )
        throw new SyntaxError('Invalid Base64 padding');
    }
    this.emitted += written;
    this.pending = pending;
    this.bits = bits;
    this.padding = padding;
    return output;
  }
}

export function createBase64Decoder(options?: BodyDecodeOptions): BodyDecoder {
  return bodyDecoder(
    new Base64State(decodeMode(options), decodedLimit(options)),
    encodedLimit(options)
  );
}

export function decodeBase64Bytes(
  raw: LettercoderInput,
  mode: DecodeMode = 'permissive',
  maximum = Infinity
): Uint8Array<ArrayBuffer> {
  if (
    // Native decoding may allocate from the raw input size. Use the same
    // counting decoder as byte input if the upper bound exceeds the limit.
    typeof raw === 'string' &&
    Math.floor((raw.length * 3) / 4) <= maximum &&
    'fromBase64' in Uint8Array &&
    typeof Uint8Array.fromBase64 === 'function'
  ) {
    try {
      return Uint8Array.fromBase64(raw, {
        alphabet:
          raw.includes('-') || raw.includes('_') ? 'base64url' : 'base64',
        lastChunkHandling: 'strict',
      });
    } catch (error) {
      // Mixed alphabets and permissive recovery need the JS decoder.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return new Base64State(mode, maximum).decode(raw, true);
}

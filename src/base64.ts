import {
  bodyPolicy,
  DecodeLimitError,
  DecodeSyntaxError,
  decodeMode,
  type DecodeMode,
  type DecodeOptions,
  type BodyDecodeOptions,
} from './policy.js';
import {
  checkInput,
  codeAt,
  shrink,
  type DecodedBytes,
  type LettercoderInput,
} from './input.js';
import { bodyDecoder, type BodyDecoder } from './stream.js';

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const digits = new Int8Array(128).fill(-1);
for (let i = 0; i < alphabet.length; i++) digits[alphabet.charCodeAt(i)] = i;
digits[45] = 62; // URL-safe '-'
digits[95] = 63; // URL-safe '_'

const SPACE = -2;
const PADDING = -3;
for (let code = 9; code <= 13; code++) digits[code] = SPACE;
digits[32] = SPACE;
digits[61] = PADDING;

function digitAt(input: LettercoderInput, index: number) {
  const code = codeAt(input, index);
  return code <= 127 ? digits[code] : -1;
}

// Count the bytes a write completes, starting from the bits left over by
// earlier writes. Strict decoding stops at padding. Permissive decoding
// treats padding as the end of a segment and drops its leftover bits, so
// concatenated bodies such as "YQ==Yg==" decode in full.
// Without a budget this is an estimate: strict mode counts stray characters
// without validating them. A decoder always supplies a budget, even Infinity.
function byteCount(
  input: LettercoderInput,
  permissive: boolean,
  offset: number,
  bits: number,
  pending = 0,
  maximum?: number,
  maxBytes = Infinity
) {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    const digit = digitAt(input, i);
    if (digit === PADDING) {
      if (!permissive) break;
      if (
        maximum !== undefined &&
        (bits === 6 || !hasZeroPadBits(pending, bits))
      )
        throw new DecodeSyntaxError('BASE64_PADDING', offset + i);
      pending = 0;
      bits = 0;
      continue;
    }
    if (digit < 0) {
      if (permissive || digit === SPACE) continue;
      if (maximum !== undefined)
        throw new DecodeSyntaxError('BASE64_DIGIT', offset + i);
    }
    pending = (pending << 6) | digit;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    if (++count > maxBytes && maximum !== undefined)
      throw new DecodeLimitError(maximum);
  }
  return count;
}

/** Size estimate for a valid Base64 body. Does not validate the input. */
export function base64DecodedLength(
  input: LettercoderInput,
  options?: DecodeOptions
): number {
  checkInput(input);
  return byteCount(input, decodeMode(options) === 'permissive', 0, 0);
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

  decode(input: LettercoderInput, final: boolean, offset = 0): DecodedBytes {
    let { pending, bits, padding } = this;
    // Include residual bits from the previous write. Stop at the first
    // digit that would complete one byte beyond the budget. Once strict
    // padding starts, only its suffix and ignored characters are possible.
    // Validate them in order without reserving any more bytes.
    const count = padding
      ? 0
      : byteCount(
          input,
          this.permissive,
          offset,
          bits,
          pending,
          this.maximum,
          this.maximum - this.emitted
        );
    const output = new Uint8Array(count);
    let written = 0;
    for (let i = 0; i < input.length; i++) {
      const digit = digitAt(input, i);
      if (digit === SPACE) continue;
      if (digit === PADDING && this.permissive) {
        // byteCount already validated leftover bits before allocating output.
        this.sawNoise = true;
        pending = 0;
        bits = 0;
        continue;
      }
      if (digit === PADDING) {
        // Two or three final digits leave four or two unused bits.
        padding++;
        if (
          (bits !== 2 && bits !== 4) ||
          padding * 2 > bits ||
          !hasZeroPadBits(pending, bits)
        )
          throw new DecodeSyntaxError('BASE64_PADDING', offset + i);
        continue;
      }
      if (digit < 0) {
        if (this.permissive) {
          this.sawNoise = true;
          continue;
        }
        throw new DecodeSyntaxError('BASE64_DIGIT', offset + i);
      }
      if (padding)
        throw new DecodeSyntaxError('BASE64_TRAILING_DATA', offset + i);
      pending = (pending << 6) | digit;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        output[written++] = pending >> bits;
      }
    }
    if (written || bits) this.sawDigit = true;
    if (final && this.sawNoise && !this.sawDigit)
      throw new DecodeSyntaxError('BASE64_EMPTY', offset + input.length);
    if (final && bits !== padding * 2) {
      // Only a completely omitted suffix can be recovered. A single
      // leftover digit has no byte representation in either mode.
      if (
        !this.permissive ||
        padding ||
        bits === 6 ||
        !hasZeroPadBits(pending, bits)
      )
        throw new DecodeSyntaxError('BASE64_PADDING', offset + input.length);
    }
    this.emitted += written;
    this.pending = pending;
    this.bits = bits;
    this.padding = padding;
    return output;
  }
}

export function createBase64Decoder(options?: BodyDecodeOptions): BodyDecoder {
  const policy = bodyPolicy(options);
  return bodyDecoder(
    new Base64State(policy.mode, policy.maxDecodedBytes),
    policy.maxEncodedLength
  );
}

function nativeBase64(
  raw: string,
  maximum: number,
  compact: boolean
): DecodedBytes | undefined {
  const upperBound = Math.floor((raw.length * 3) / 4);
  const bounded = upperBound > maximum;
  // Allow for padding and MIME wrapping near the limit. Leave much larger
  // inputs to the counting pass, which can fail before allocating.
  if (bounded && (!maximum || raw.length > maximum * 1.5 + 4)) return;
  if (bounded && !('setFromBase64' in Uint8Array.prototype)) return;

  const options = {
    alphabet: raw.includes('-') || raw.includes('_') ? 'base64url' : 'base64',
    lastChunkHandling: 'strict',
  } as const;

  if (!bounded) {
    if (
      'fromBase64' in Uint8Array &&
      typeof Uint8Array.fromBase64 === 'function'
    )
      return Uint8Array.fromBase64(raw, options);
    return;
  }

  const output = new Uint8Array(maximum);
  if (
    !('setFromBase64' in output) ||
    typeof output.setFromBase64 !== 'function'
  )
    return;
  const { read, written } = output.setFromBase64(raw, options);
  // A full destination may leave a suffix unvalidated. Reparse partial
  // reads to preserve limit vs. syntax error precedence.
  if (read !== raw.length) return;
  return compact ? shrink(output, written) : output.subarray(0, written);
}

export function decodeBase64Bytes(
  raw: LettercoderInput,
  mode: DecodeMode = 'permissive',
  maximum = Infinity,
  compact = true
): DecodedBytes {
  if (typeof raw === 'string') {
    try {
      const bytes = nativeBase64(raw, maximum, compact);
      if (bytes) return bytes;
    } catch (error) {
      // Mixed alphabets, permissive recovery and error offsets need JS.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return new Base64State(mode, maximum).decode(raw, true);
}

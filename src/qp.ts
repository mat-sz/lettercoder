import {
  bodyPolicy,
  DecodeLimitError,
  type DecodeMode,
  type BodyDecodeOptions,
} from './policy.js';
import { bodyDecoder, type BodyDecoder } from './stream.js';
import { codeAt, type DecodedBytes, type LettercoderInput } from './input.js';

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

/** Decode a validated RFC 2047 Q payload. Only literal underscores mean spaces. */
export function decodeQBytes(input: string): DecodedBytes {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === CHAR_EQUALS) {
      bytes[written++] =
        (HEX_DIGITS[input.charCodeAt(i + 1)] << 4) |
        HEX_DIGITS[input.charCodeAt(i + 2)];
      i += 2;
    } else {
      bytes[written++] = code === CHAR_UNDERSCORE ? CHAR_SPACE : code;
    }
  }
  return written === bytes.length ? bytes : bytes.subarray(0, written);
}

// A zero-length destination skips all stores while keeping the same scan.
const countOnly = new Uint8Array(0);

// Only pay for a sizing pass when many raw bytes will disappear. Sample
// across the chunk so a plain-text prefix doesn't mask an escaped body.
function denselyEscaped(input: LettercoderInput) {
  if (input.length < 65536) return false;
  let escapes = 0;
  for (let block = 0; block < 8; block++) {
    const start = Math.floor((block * input.length) / 8);
    for (let i = start; i < start + 64; i++)
      if (codeAt(input, i) === CHAR_EQUALS) escapes++;
  }
  return escapes >= 64;
}

function pendingLength(equals: boolean, firstHex: number) {
  return equals ? 1 : firstHex >= 0 ? 2 : 0;
}

// The strict physical line limit includes all three bytes of an escape and
// the equals sign of a soft break. CRLF itself consumes no space.
class PhysicalLine {
  private length = 0;

  advance(count: number) {
    this.length += count;
    if (this.length > 76)
      throw new SyntaxError('Quoted-printable line exceeds 76 characters');
  }

  accept(code: number, afterCR: boolean) {
    if (afterCR !== (code === CHAR_LF))
      throw new SyntaxError('Invalid quoted-printable line ending');
    if (afterCR) this.length = 0;
    else if (code !== CHAR_CR) this.advance(1);
  }
}

function hexDigit(code: number, strict: boolean) {
  if (strict && code >= 0x61 && code <= 0x66)
    throw new SyntaxError('Lowercase quoted-printable escape');
  return HEX_DIGITS[code];
}

const INCOMPLETE = -1;
const SOFT_CRLF = -2;
const SOFT_LF = -3;

// Read a complete escape without changing the pending state. Malformed
// sequences fall back to the same logic used for escapes split across writes.
function readEscape(a: number, b: number, strict: boolean) {
  if (a === CHAR_CR && b === CHAR_LF) return SOFT_CRLF;
  if (a === CHAR_LF) return SOFT_LF;
  const high = hexDigit(a, strict);
  if (!(high >= 0)) return INCOMPLETE;
  const low = hexDigit(b, strict);
  return low >= 0 ? (high << 4) | low : INCOMPLETE;
}

class QuotedPrintableState {
  private readonly strict: boolean;

  constructor(
    mode: DecodeMode,
    private readonly maximum = Infinity
  ) {
    this.strict = mode === 'strict';
    if (this.strict) this.line = new PhysicalLine();
  }

  // Retain only undecided input between chunks: a literal '=' or '=H',
  // trailing transport whitespace and a possible CR before LF.
  private tail?: DecodedBytes;
  private emitted = 0;
  private length = 0;
  private equals = false;
  private firstHex = -1;
  private cr = false;
  private readonly line?: PhysicalLine;

  private bufferFor(
    input: LettercoderInput,
    final: boolean,
    remaining: number
  ) {
    let validated = false;
    let capacity = this.length + input.length;
    if (capacity > remaining || denselyEscaped(input)) {
      // Measure with the same state machine before allocating. A long run
      // of undecided padding needs only a count beyond the remaining budget.
      const size = this.scan(input, final, remaining, countOnly, true);
      validated = true;
      capacity = final ? size.ready : Math.min(size.written, remaining);
    }
    let bytes = this.tail;
    if (!bytes || capacity > bytes.length) {
      // Complete small chunks need a single exact-sized allocation. Only
      // grow geometrically while carrying undecided data across writes.
      if (this.length) {
        const growth = Math.max(64, Math.floor(this.length / 4));
        capacity = Math.min(
          remaining,
          Math.max(capacity, this.length + growth)
        );
      }
      bytes = new Uint8Array(capacity);
      if (this.tail) bytes.set(this.tail.subarray(0, this.length));
    }

    return { bytes, validated };
  }

  decode(
    input: LettercoderInput,
    final: boolean,
    compact = true
  ): DecodedBytes {
    const remaining = this.maximum - this.emitted;
    const { bytes, validated } = this.bufferFor(input, final, remaining);
    const { ready, written, cr, equals, firstHex } = this.scan(
      input,
      final,
      remaining,
      bytes,
      !validated
    );
    if (final) {
      if (ready === bytes.length) return bytes;
      return compact ? bytes.slice(0, ready) : bytes.subarray(0, ready);
    }

    this.emitted += ready;
    this.cr = cr;
    this.equals = equals;
    this.firstHex = firstHex;
    this.length = written - ready;
    if (ready === 0 && this.length && bytes.length <= this.length * 2) {
      this.tail = bytes;
      return new Uint8Array(0);
    }
    this.tail = this.length ? bytes.slice(ready, written) : undefined;
    return ready === bytes.length ? bytes : bytes.slice(0, ready);
  }

  private scan(
    input: LettercoderInput,
    final: boolean,
    remaining: number,
    bytes: Uint8Array,
    validate: boolean
  ) {
    let { equals, firstHex, cr } = this;
    let written = this.length;
    let contentEnd = pendingLength(equals, firstHex);
    const line = validate ? this.line : undefined;

    for (let i = 0; i < input.length; i++) {
      // A pending "=" or "=H" can still collapse into a single byte or
      // disappear at a soft break. Charge only irrevocable content.
      if (
        contentEnd > remaining &&
        contentEnd - pendingLength(equals, firstHex) > remaining
      )
        throw new DecodeLimitError(this.maximum);
      const code = codeAt(input, i);
      if (code > 255)
        throw new RangeError(
          'Quoted-printable input must contain only byte values'
        );
      line?.accept(code, cr);
      if (this.strict && firstHex >= 0 && !(HEX_DIGITS[code] >= 0))
        throw new SyntaxError('Incomplete quoted-printable escape');

      if (code === CHAR_LF) {
        written = contentEnd;
        if (equals) {
          written--; // A literal '=', never an encoded '=3D', marks a soft break.
        } else {
          if (cr) {
            if (written < bytes.length) bytes[written] = CHAR_CR;
            written++;
          }
          if (written < bytes.length) bytes[written] = CHAR_LF;
          written++;
        }
        cr = equals = false;
        firstHex = -1;
        contentEnd = written;
        continue;
      }

      if (cr) {
        if (this.strict && equals) throw new SyntaxError('Invalid soft break');
        // A standalone CR is literal content, including preceding whitespace.
        contentEnd = written;
        equals = cr = false;
        firstHex = -1;
      }
      if (code === CHAR_CR) {
        if (written < bytes.length) bytes[written] = code;
        written++;
        cr = true;
        continue;
      }

      if (firstHex >= 0) {
        const low = hexDigit(code, this.strict);
        if (low >= 0) {
          if (written - 2 < bytes.length)
            bytes[written - 2] = (firstHex << 4) | low;
          firstHex = -1;
          contentEnd = --written;
          continue;
        }
        firstHex = -1;
      }
      if (code === CHAR_SPACE || code === CHAR_TAB) {
        if (written < bytes.length) bytes[written] = code;
        written++;
        continue;
      }
      // Complete escapes and soft breaks within one chunk need no pending
      // state or intermediate stores. Partial and malformed ones fall through.
      if (code === CHAR_EQUALS && !equals && i + 2 < input.length) {
        const value = readEscape(
          codeAt(input, i + 1),
          codeAt(input, i + 2),
          this.strict
        );
        if (value !== INCOMPLETE) {
          if (value >= 0) {
            line?.advance(2);
            if (written < bytes.length) bytes[written] = value;
            written++;
          } else {
            line?.accept(CHAR_LF, value === SOFT_CRLF);
          }
          contentEnd = written;
          i += value === SOFT_LF ? 1 : 2;
          continue;
        }
      }
      if (this.strict && (code < 32 || code > 126))
        throw new SyntaxError('Invalid quoted-printable literal');
      if (equals) {
        if (written === contentEnd && HEX_DIGITS[code] >= 0)
          firstHex = hexDigit(code, this.strict);
        else if (this.strict)
          throw new SyntaxError('Invalid quoted-printable escape');
      }
      equals = code === CHAR_EQUALS;
      if (written < bytes.length) bytes[written] = code;
      written++;
      contentEnd = written;
    }

    const ready = final
      ? cr
        ? written
        : contentEnd
      : contentEnd - pendingLength(equals, firstHex);
    if (ready > remaining) throw new DecodeLimitError(this.maximum);
    if (final && this.strict && cr)
      throw new SyntaxError('Invalid quoted-printable line ending');
    if (final && this.strict && (equals || firstHex >= 0))
      throw new SyntaxError('Incomplete quoted-printable escape');
    return { ready, written, cr, equals, firstHex };
  }
}

export function decodeQuotedPrintableBytes(
  input: LettercoderInput,
  mode: DecodeMode,
  maximum = Infinity,
  compact = true
): DecodedBytes {
  return new QuotedPrintableState(mode, maximum).decode(input, true, compact);
}

export function createQuotedPrintableDecoder(
  options?: BodyDecodeOptions
): BodyDecoder {
  const policy = bodyPolicy(options);
  return bodyDecoder(
    new QuotedPrintableState(policy.mode, policy.maxDecodedBytes),
    policy.maxEncodedLength
  );
}

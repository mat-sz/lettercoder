import {
  bodyPolicy,
  DecodeLimitError,
  DecodeSyntaxError,
  type DecodeMode,
  type BodyDecodeOptions,
} from './policy.js';
import { bodyDecoder, type BodyDecoder } from './stream.js';
import {
  checkInput,
  codeAt,
  shrink,
  unsharedBytes,
  type DecodedBytes,
  type LettercoderInput,
} from './input.js';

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

/** Encode UTF-8 text or binary bytes as a quoted-printable body (RFC 2045). */
export function encodeQuotedPrintable(input: LettercoderInput): string {
  checkInput(input);
  const text = typeof input === 'string';
  const bytes = text ? new TextEncoder().encode(input) : unsharedBytes(input);
  const hardBreak = (i: number) =>
    text && bytes[i] === CHAR_CR && bytes[i + 1] === CHAR_LF;
  const hex = '0123456789ABCDEF';
  const lines: string[] = [];
  const line: string[] = [];
  let column = 0;
  function endLine() {
    lines.push(line.join(''));
    line.length = 0;
    column = 0;
  }

  for (let i = 0; i < bytes.length; i++) {
    if (hardBreak(i)) {
      endLine();
      i++;
      continue;
    }

    const byte = bytes[i];
    const last = i + 1 === bytes.length || hardBreak(i + 1);
    const literal =
      (byte > CHAR_SPACE && byte <= 0x7e && byte !== CHAR_EQUALS) ||
      (!last && (byte === CHAR_TAB || byte === CHAR_SPACE));
    const token = literal
      ? String.fromCharCode(byte)
      : '=' + hex[byte >> 4] + hex[byte & 15];
    // Reserve column 76 for a soft break unless this ends the logical line.
    if (column + token.length > (last ? 76 : 75)) {
      line.push('=');
      endLine();
    }
    line.push(token);
    column += token.length;
  }
  endLine();
  return lines.join('\r\n');
}

/** Decode a validated RFC 2047 Q payload. Only literal underscores mean spaces. */
export function decodeQBytes(input: string): DecodedBytes {
  const bytes = new Uint8Array(input.length);
  let written = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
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

// Pending escape state is either absent, a literal '=' or one hex nibble.
const NONE = -1;
const EQUALS = -2;
function pendingLength(escape: number) {
  return escape === NONE ? 0 : escape === EQUALS ? 1 : 2;
}

// RFC 2045 section 6.7 limits the encoded segment before transport padding.
// Check the position of significant characters only. Whitespace becomes
// significant if another character follows it before the line ending.
class PhysicalLine {
  private start = 0;

  checkPosition(offset: number) {
    if (offset - this.start >= 76)
      throw new DecodeSyntaxError('QP_LINE_LENGTH', this.start + 76);
  }

  accept(code: number, afterCR: boolean, offset: number) {
    if (afterCR !== (code === CHAR_LF))
      throw new DecodeSyntaxError('QP_LINE_ENDING', offset);
    if (afterCR) this.start = offset + 1;
    else if (code !== CHAR_CR && code !== CHAR_SPACE && code !== CHAR_TAB)
      this.checkPosition(offset);
  }
}

function hexDigit(code: number, strict: boolean, offset: number) {
  if (strict && code >= 0x61 && code <= 0x66)
    throw new DecodeSyntaxError('QP_LOWERCASE', offset);
  return HEX_DIGITS[code];
}

function fastHexDigit(code: number, strict: boolean) {
  if (strict && code >= 0x61 && code <= 0x66) return -1;
  return HEX_DIGITS[code];
}

const INCOMPLETE = -1;
const SOFT_CRLF = -2;
const SOFT_LF = -3;

// Read a complete escape without changing the pending state. Malformed or
// strict-rejected sequences fall back to the same logic used for escapes split
// across writes so line length, budget and syntax precedence match streaming.
function readEscape(a: number, b: number, strict: boolean) {
  if (a === CHAR_CR && b === CHAR_LF) return SOFT_CRLF;
  if (!strict && a === CHAR_LF) return SOFT_LF;
  const high = fastHexDigit(a, strict);
  if (!(high >= 0)) return INCOMPLETE;
  const low = fastHexDigit(b, strict);
  return low >= 0 ? (high << 4) | low : INCOMPLETE;
}

// The logical tail may exceed the bytes retained when padding exceeds
// the remaining budget. If that padding becomes content, the scan fails.
class PendingOutput {
  private tail?: DecodedBytes;
  length = 0;

  reserve(capacity: number, remaining: number) {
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

    return bytes;
  }

  release(bytes: DecodedBytes, ready: number, written: number) {
    this.length = written - ready;
    if (
      ready === 0 &&
      this.length &&
      bytes.length <= Math.max(128, this.length * 2)
    ) {
      this.tail = bytes;
      return new Uint8Array(0);
    }
    this.tail = this.length ? bytes.slice(ready, written) : undefined;
    return shrink(bytes, ready);
  }
}

class QuotedPrintableState {
  private readonly strict: boolean;
  private readonly line?: PhysicalLine;
  private readonly output = new PendingOutput();
  private emitted = 0;
  private escape = NONE;
  private cr = false;

  constructor(
    mode: DecodeMode,
    private readonly maximum = Infinity
  ) {
    this.strict = mode === 'strict';
    if (this.strict) this.line = new PhysicalLine();
  }

  decode(
    input: LettercoderInput,
    final: boolean,
    offset = 0,
    compact = true
  ): DecodedBytes {
    const remaining = this.maximum - this.emitted;
    let capacity = this.output.length + input.length;
    const measure = capacity > remaining || denselyEscaped(input);
    if (measure) {
      // Only the first pass advances physical line state.
      const size = this.scan(
        input,
        final,
        offset,
        remaining,
        countOnly,
        this.line
      );
      capacity = final ? size.ready : Math.min(size.written, remaining);
    }
    const bytes = this.output.reserve(capacity, remaining);
    const { ready, written, cr, escape } = this.scan(
      input,
      final,
      offset,
      remaining,
      bytes,
      measure ? undefined : this.line
    );
    if (final) {
      return compact ? shrink(bytes, ready) : bytes.subarray(0, ready);
    }
    this.emitted += ready;
    this.cr = cr;
    this.escape = escape;
    return this.output.release(bytes, ready, written);
  }

  private scan(
    input: LettercoderInput,
    final: boolean,
    offset: number,
    remaining: number,
    bytes: Uint8Array,
    line?: PhysicalLine
  ) {
    let { escape, cr } = this;
    let written = this.output.length;
    let contentEnd = pendingLength(escape);

    for (let i = 0; i < input.length; i++) {
      // A pending "=" or "=H" can still collapse into a single byte or
      // disappear at a soft break. Charge only irrevocable content.
      if (
        contentEnd > remaining &&
        contentEnd - pendingLength(escape) > remaining
      )
        throw new DecodeLimitError(this.maximum);
      const code = codeAt(input, i);
      if (code > 255)
        throw new RangeError(
          'Quoted-printable input must contain only byte values'
        );
      line?.accept(code, cr, offset + i);

      // Consume complete escapes and ordinary printable bytes directly.
      // Incomplete escapes use the same path as ones split across writes.
      if (!cr && escape === NONE && code > CHAR_SPACE && code <= 126) {
        if (code !== CHAR_EQUALS) {
          if (written < bytes.length) bytes[written] = code;
          contentEnd = ++written;
          continue;
        }
        if (i + 2 < input.length) {
          const value = readEscape(
            codeAt(input, i + 1),
            codeAt(input, i + 2),
            this.strict
          );
          if (value !== INCOMPLETE) {
            i += value === SOFT_LF ? 1 : 2;
            if (value >= 0) {
              line?.checkPosition(offset + i);
              if (written < bytes.length) bytes[written] = value;
              written++;
            } else {
              line?.accept(CHAR_LF, value === SOFT_CRLF, offset + i);
            }
            contentEnd = written;
            continue;
          }
        }
      }
      if (this.strict && escape >= 0 && !(HEX_DIGITS[code] >= 0))
        throw new DecodeSyntaxError('QP_INCOMPLETE', offset + i);

      if (code === CHAR_LF) {
        written = contentEnd;
        if (escape === EQUALS) {
          written--; // A literal '=', never an encoded '=3D', marks a soft break.
        } else {
          if (cr) {
            if (written < bytes.length) bytes[written] = CHAR_CR;
            written++;
          }
          if (written < bytes.length) bytes[written] = CHAR_LF;
          written++;
        }
        cr = false;
        escape = NONE;
        contentEnd = written;
        continue;
      }

      if (cr) {
        // A standalone CR is literal content, including preceding whitespace.
        contentEnd = written;
        cr = false;
        escape = NONE;
      }
      if (code === CHAR_CR) {
        if (written < bytes.length) bytes[written] = code;
        written++;
        cr = true;
        continue;
      }

      if (escape >= 0) {
        const low = hexDigit(code, this.strict, offset + i);
        if (low >= 0) {
          if (written - 2 < bytes.length)
            bytes[written - 2] = (escape << 4) | low;
          escape = NONE;
          contentEnd = --written;
          continue;
        }
        escape = NONE;
      }
      if (code === CHAR_SPACE || code === CHAR_TAB) {
        // A longer run can only be padding on a valid strict line.
        if (this.strict && written - contentEnd >= 76) continue;
        if (written < bytes.length) bytes[written] = code;
        written++;
        continue;
      }
      if (this.strict && (code < 32 || code > 126))
        throw new DecodeSyntaxError('QP_LITERAL', offset + i);
      if (escape === EQUALS) {
        if (written === contentEnd && HEX_DIGITS[code] >= 0)
          escape = hexDigit(code, this.strict, offset + i);
        else if (this.strict)
          throw new DecodeSyntaxError('QP_ESCAPE', offset + i);
        else escape = code === CHAR_EQUALS ? EQUALS : NONE;
      } else if (code === CHAR_EQUALS) escape = EQUALS;
      if (written < bytes.length) bytes[written] = code;
      written++;
      contentEnd = written;
    }

    // A final '=' ends the last line, so it is a soft line break. Strict
    // mode rejects it below because the line has no CRLF.
    const ready = final
      ? cr
        ? written
        : contentEnd - (escape === EQUALS ? 1 : 0)
      : contentEnd - pendingLength(escape);
    if (ready > remaining) throw new DecodeLimitError(this.maximum);
    if (final && this.strict && cr)
      throw new DecodeSyntaxError('QP_LINE_ENDING', offset + input.length);
    if (final && this.strict && escape !== NONE)
      throw new DecodeSyntaxError('QP_INCOMPLETE', offset + input.length);
    return { ready, written, cr, escape };
  }
}

export function decodeQuotedPrintableBytes(
  input: LettercoderInput,
  mode: DecodeMode,
  maximum = Infinity,
  compact = true
): DecodedBytes {
  return new QuotedPrintableState(mode, maximum).decode(
    input,
    true,
    0,
    compact
  );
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

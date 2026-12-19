import { decodeMode, type DecodeMode, type DecodeOptions } from './policy.js';
import { bodyDecoder, type BodyDecoder } from './stream.js';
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

/** Decode a validated RFC 2047 Q payload. Only literal underscores mean spaces. */
export function decodeQBytes(input: string): Uint8Array<ArrayBuffer> {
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

class QuotedPrintableState {
  private readonly strict: boolean;

  constructor(mode: DecodeMode) {
    this.strict = mode === 'strict';
  }

  // Retain only undecided input between chunks: a literal '=' or '=H',
  // trailing transport whitespace and a possible CR before LF.
  private tail?: Uint8Array<ArrayBuffer>;
  private length = 0;
  private equals = false;
  private firstHex = -1;
  private cr = false;

  decode(input: LettercoderInput, final: boolean): Uint8Array<ArrayBuffer> {
    let { equals, firstHex, cr } = this;
    let written = this.length;
    let contentEnd = equals ? 1 : firstHex >= 0 ? 2 : 0;
    const capacity = written + input.length;
    let bytes = this.tail;
    if (!bytes || capacity > bytes.length) {
      // Grow geometrically for long runs of spaces split across many chunks.
      bytes = new Uint8Array(Math.max(capacity, written * 2));
      if (this.tail) bytes.set(this.tail.subarray(0, written));
    }

    for (let i = 0; i < input.length; i++) {
      const code = codeAt(input, i);
      if (code > 255)
        throw new RangeError(
          'Quoted-printable input must contain only byte values'
        );

      if (this.strict && firstHex >= 0 && !(HEX_DIGITS[code] >= 0))
        throw new SyntaxError('Incomplete quoted-printable escape');

      if (code === CHAR_LF) {
        written = contentEnd;
        if (equals) {
          written--; // A literal '=', never an encoded '=3D', marks a soft break.
        } else {
          if (cr) bytes[written++] = CHAR_CR;
          bytes[written++] = CHAR_LF;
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
        bytes[written++] = code;
        cr = true;
        continue;
      }

      if (firstHex >= 0) {
        const low = HEX_DIGITS[code];
        if (low >= 0) {
          bytes[written - 2] = (firstHex << 4) | low;
          firstHex = -1;
          contentEnd = --written;
          continue;
        }
        firstHex = -1;
      }
      if (code === CHAR_SPACE || code === CHAR_TAB) {
        bytes[written++] = code;
        continue;
      }
      if (this.strict && (code < 32 || code > 126))
        throw new SyntaxError('Invalid quoted-printable literal');
      if (equals) {
        if (written === contentEnd && HEX_DIGITS[code] >= 0)
          firstHex = HEX_DIGITS[code];
        else if (this.strict)
          throw new SyntaxError('Invalid quoted-printable escape');
      }
      equals = code === CHAR_EQUALS;
      bytes[written++] = code;
      contentEnd = written;
    }

    if (final) {
      if (this.strict && (equals || firstHex >= 0))
        throw new SyntaxError('Incomplete quoted-printable escape');
      return bytes.subarray(0, cr ? written : contentEnd);
    }

    const ready = contentEnd - (equals ? 1 : firstHex >= 0 ? 2 : 0);
    this.cr = cr;
    this.equals = equals;
    this.firstHex = firstHex;
    this.length = written - ready;
    if (ready === 0 && bytes.length <= this.length * 2) {
      this.tail = bytes;
      return new Uint8Array(0);
    }
    this.tail = this.length ? bytes.slice(ready, written) : undefined;
    return ready === bytes.length ? bytes : bytes.subarray(0, ready);
  }
}

export function decodeQuotedPrintableBytes(
  input: LettercoderInput,
  mode: DecodeMode
): Uint8Array<ArrayBuffer> {
  return new QuotedPrintableState(mode).decode(input, true);
}

export function createQuotedPrintableDecoder(
  options?: DecodeOptions
): BodyDecoder {
  return bodyDecoder(new QuotedPrintableState(decodeMode(options)));
}

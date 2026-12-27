import {
  bodyPolicy,
  checkEncodedLength,
  DecodeLimitError,
  DecodeSyntaxError,
  type DecodeMode,
  displayLabel,
  stringOption,
  type BodyDecodeOptions,
} from './policy.js';
import {
  checkInput,
  codeAt,
  type DecodedBytes,
  type LettercoderInput,
} from './input.js';
import { decodeBase64Bytes } from './base64.js';
import { decodeQuotedPrintableBytes } from './qp.js';
import { decodeCharset, textPolicy, type TextDecodeOptions } from './text.js';

// A missing charset from a JavaScript mail parser may be null.
function bodyOptions(
  encoding: string | BodyDecodeOptions | null | undefined,
  options?: BodyDecodeOptions
) {
  if (encoding == null || typeof encoding === 'string') return options;
  if (typeof encoding !== 'object' || options !== undefined)
    throw new TypeError('Expected a charset or a single options object');
  return encoding;
}

/**
 * Decode standard or URL-safe Base64. Strict mode requires the complete
 * padding suffix and rejects characters outside the alphabet and whitespace.
 */
export function decodeBase64(
  input: LettercoderInput,
  options?: BodyDecodeOptions
): DecodedBytes;
export function decodeBase64(
  input: LettercoderInput,
  encoding: undefined | null,
  options?: BodyDecodeOptions
): DecodedBytes;
export function decodeBase64(
  input: LettercoderInput,
  encoding: string,
  options?: BodyDecodeOptions & TextDecodeOptions
): string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string | null,
  options?: BodyDecodeOptions & TextDecodeOptions
): DecodedBytes | string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string | BodyDecodeOptions | null,
  options?: BodyDecodeOptions
) {
  return decodeBody(input, decodeBase64Bytes, encoding, options);
}

/**
 * Decode raw bytes or a string of code units in the range 0–255.
 * Strict mode rejects malformed escapes and unencoded non-ASCII bytes.
 */
export function decodeQuotedPrintable(
  input: LettercoderInput,
  options?: BodyDecodeOptions
): DecodedBytes;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: undefined | null,
  options?: BodyDecodeOptions
): DecodedBytes;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: string,
  options?: BodyDecodeOptions & TextDecodeOptions
): string;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | null,
  options?: BodyDecodeOptions & TextDecodeOptions
): string | DecodedBytes;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | BodyDecodeOptions | null,
  options?: BodyDecodeOptions
) {
  return decodeBody(input, decodeQuotedPrintableBytes, encoding, options);
}

type ByteDecoder = (
  input: LettercoderInput,
  mode: DecodeMode,
  maximum: number,
  compact?: boolean
) => DecodedBytes;

function decodeBody(
  input: LettercoderInput,
  decode: ByteDecoder,
  encoding?: string | BodyDecodeOptions | null,
  options?: BodyDecodeOptions
) {
  const policy = bodyPolicy(bodyOptions(encoding, options));
  checkInput(input);
  checkEncodedLength(input.length, policy.maxEncodedLength);
  if (typeof encoding === 'string') {
    const text = textPolicy(policy.mode, options);
    // The text decoder can consume a view into a larger working buffer.
    return decodeCharset(
      decode(input, policy.mode, policy.maxDecodedBytes, false),
      encoding,
      text
    );
  }
  return decode(input, policy.mode, policy.maxDecodedBytes);
}

// RFC 2045 sections 2.7 and 2.8 count octets between CRLF pairs.
function validateIdentity(input: LettercoderInput, eightBit: boolean) {
  const highest = eightBit ? 255 : 127;
  let length = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === 13 && i + 1 < input.length && codeAt(input, i + 1) === 10) {
      length = 0;
      i++;
    } else if (
      code === 0 ||
      code > highest ||
      code === 10 ||
      code === 13 ||
      ++length > 998
    ) {
      throw new DecodeSyntaxError(
        eightBit ? 'INVALID_8BIT' : 'INVALID_7BIT',
        i
      );
    }
  }
}

type Whitespace = ' ' | '\t' | '\r' | '\n';
type NormalizeLabel<S extends string> = S extends `${Whitespace}${infer Rest}`
  ? NormalizeLabel<Rest>
  : S extends `${infer Rest}${Whitespace}`
    ? NormalizeLabel<Rest>
    : Lowercase<S>;

// Only the two decoding branches allocate. A dynamic label can also return
// the original view, including its backing buffer and any subclass methods.
type TransferResult<Input, Label> = Label extends 'base64' | 'quoted-printable'
  ? DecodedBytes
  : Label extends '7bit' | '8bit' | 'binary' | ''
    ? Input
    : Input | DecodedBytes;

function isMimeWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0a;
}

function trimMimeWhitespace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isMimeWhitespace(value.charCodeAt(start))) start++;
  while (end > start && isMimeWhitespace(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

/** Decode MIME transfer encoding only. Identity and unknown encodings pass through. */
export function decodeTransferEncoding<T extends LettercoderInput>(
  input: T,
  transferEncoding?: undefined,
  options?: BodyDecodeOptions
): T;
export function decodeTransferEncoding<
  T extends LettercoderInput,
  E extends string,
>(
  input: T,
  transferEncoding: E,
  options?: BodyDecodeOptions
): TransferResult<T, NormalizeLabel<E>>;
export function decodeTransferEncoding<T extends LettercoderInput>(
  input: T,
  transferEncoding?: string,
  options?: BodyDecodeOptions
): T | DecodedBytes;
export function decodeTransferEncoding(
  input: LettercoderInput,
  transferEncoding?: string,
  options?: BodyDecodeOptions
): LettercoderInput {
  const rawLabel = stringOption('transferEncoding', transferEncoding);
  const label =
    (rawLabel !== undefined
      ? trimMimeWhitespace(rawLabel).toLowerCase()
      : '') || '7bit';
  if (label === 'base64' || label === 'quoted-printable')
    return decodeBody(
      input,
      label === 'base64' ? decodeBase64Bytes : decodeQuotedPrintableBytes,
      undefined,
      options
    );

  const policy = bodyPolicy(options);
  checkInput(input);
  checkEncodedLength(input.length, policy.maxEncodedLength);
  if (input.length > policy.maxDecodedBytes)
    throw new DecodeLimitError(policy.maxDecodedBytes);
  const strict = policy.mode === 'strict';
  if (label === '7bit' || label === '8bit') {
    if (strict) validateIdentity(input, label === '8bit');
  } else if (
    label !== 'binary' &&
    (strict || policy.rejectUnknownTransferEncoding)
  ) {
    throw new RangeError(
      `Unsupported transfer encoding: ${displayLabel(label)}`
    );
  }
  return input;
}

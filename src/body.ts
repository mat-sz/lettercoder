import {
  decodedLimit,
  encodedLimit,
  checkEncodedLength,
  DecodeLimitError,
  decodeMode,
  type BodyDecodeOptions,
} from './policy.js';
import { codeAt, type LettercoderInput } from './input.js';
import { decodeBase64Bytes } from './base64.js';
import { decodeQuotedPrintableBytes } from './qp.js';
import { decodeText } from './text.js';

// A missing charset from a JavaScript mail parser may be null.
function bodyOptions(
  encoding: string | BodyDecodeOptions | null | undefined,
  options?: BodyDecodeOptions
) {
  return encoding != null && typeof encoding === 'object' ? encoding : options;
}

/**
 * Decode standard or URL-safe Base64. Strict mode requires the complete
 * padding suffix and rejects characters outside the alphabet and whitespace.
 */
export function decodeBase64(
  input: LettercoderInput,
  options?: BodyDecodeOptions
): Uint8Array<ArrayBuffer>;
export function decodeBase64(
  input: LettercoderInput,
  encoding: undefined | null,
  options?: BodyDecodeOptions
): Uint8Array<ArrayBuffer>;
export function decodeBase64(
  input: LettercoderInput,
  encoding: string,
  options?: BodyDecodeOptions
): string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string | null,
  options?: BodyDecodeOptions
): Uint8Array<ArrayBuffer> | string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string | BodyDecodeOptions | null,
  options?: BodyDecodeOptions
) {
  const policy = bodyOptions(encoding, options);
  checkEncodedLength(input.length, encodedLimit(policy));
  const bytes = decodeBase64Bytes(
    input,
    decodeMode(policy),
    decodedLimit(policy)
  );
  return typeof encoding === 'string'
    ? decodeText(bytes, encoding, policy)
    : bytes;
}

/**
 * Decode raw bytes or a string of code units in the range 0–255.
 * Strict mode rejects malformed escapes and unencoded non-ASCII bytes.
 */
export function decodeQuotedPrintable(
  input: LettercoderInput,
  options?: BodyDecodeOptions
): Uint8Array<ArrayBuffer>;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: undefined | null,
  options?: BodyDecodeOptions
): Uint8Array<ArrayBuffer>;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: string,
  options?: BodyDecodeOptions
): string;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | null,
  options?: BodyDecodeOptions
): string | Uint8Array<ArrayBuffer>;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | BodyDecodeOptions | null,
  options?: BodyDecodeOptions
) {
  const policy = bodyOptions(encoding, options);
  checkEncodedLength(input.length, encodedLimit(policy));
  const bytes = decodeQuotedPrintableBytes(
    input,
    decodeMode(policy),
    decodedLimit(policy)
  );
  if (typeof encoding === 'string') return decodeText(bytes, encoding, policy);
  // A small byte result should not retain the entire input-sized buffer.
  return bytes.length === bytes.buffer.byteLength ? bytes : bytes.slice();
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
  ? Uint8Array<ArrayBuffer>
  : Label extends '7bit' | '8bit' | 'binary' | ''
    ? Input
    : Input | Uint8Array<ArrayBuffer>;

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
): T | Uint8Array<ArrayBuffer>;
export function decodeTransferEncoding(
  input: LettercoderInput,
  transferEncoding?: string,
  options?: BodyDecodeOptions
): LettercoderInput {
  const label = transferEncoding?.trim().toLowerCase();
  switch (label) {
    case 'base64':
      return decodeBase64(input, options);
    case 'quoted-printable':
      return decodeQuotedPrintable(input, options);
    default: {
      const strict = decodeMode(options) === 'strict';
      const maximum = decodedLimit(options);
      checkEncodedLength(input.length, encodedLimit(options));
      if (input.length > maximum) throw new DecodeLimitError(maximum);
      if (
        label &&
        label !== '7bit' &&
        label !== '8bit' &&
        label !== 'binary' &&
        (strict || options?.rejectUnknownTransferEncoding)
      )
        throw new RangeError(`Unsupported transfer encoding: ${label}`);
      if (strict && label === '7bit') {
        for (let i = 0; i < input.length; i++)
          if (codeAt(input, i) > 127)
            throw new SyntaxError('Invalid 7bit body');
      }
      return input;
    }
  }
}

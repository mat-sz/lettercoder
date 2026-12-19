import type { LettercoderInput } from './input.js';
import { decodeBase64Bytes } from './base64.js';
import { decodeQuotedPrintableBytes } from './qp.js';
import { decodeText } from './text.js';

/**
 * Decode standard or URL-safe Base64 bodies with optional ASCII whitespace.
 * @throws SyntaxError for invalid digits, padding or nonzero padding bits.
 */
export function decodeBase64(
  input: LettercoderInput,
  encoding?: undefined
): Uint8Array<ArrayBuffer>;
export function decodeBase64(input: LettercoderInput, encoding: string): string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string
): Uint8Array<ArrayBuffer> | string;
export function decodeBase64(input: LettercoderInput, encoding?: string) {
  const bytes = decodeBase64Bytes(input);
  return encoding === undefined ? bytes : decodeText(bytes, encoding);
}

/**
 * Decodes Quoted-Printable (RFC 2045) bodies.
 * @param input Raw bytes or a string of code units in the range 0–255.
 * @param encoding Omit or pass undefined to return a Uint8Array.
 * @throws RangeError for non-byte input or an empty or unsupported encoding label.
 */
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: undefined
): Uint8Array<ArrayBuffer>;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: string
): string;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | undefined
): string | Uint8Array<ArrayBuffer>;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string
) {
  const bytes = decodeQuotedPrintableBytes(input);
  if (encoding !== undefined) {
    return decodeText(bytes, encoding);
  }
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
  transferEncoding?: undefined
): T;
export function decodeTransferEncoding<
  T extends LettercoderInput,
  E extends string,
>(input: T, transferEncoding: E): TransferResult<T, NormalizeLabel<E>>;
export function decodeTransferEncoding<T extends LettercoderInput>(
  input: T,
  transferEncoding?: string
): T | Uint8Array<ArrayBuffer>;
export function decodeTransferEncoding(
  input: LettercoderInput,
  transferEncoding?: string
): LettercoderInput {
  switch (transferEncoding?.trim().toLowerCase()) {
    case 'base64':
      return decodeBase64(input);
    case 'quoted-printable':
      return decodeQuotedPrintable(input);
    default:
      return input;
  }
}

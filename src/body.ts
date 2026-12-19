import type { LettercoderInput } from './input.js';
import { decodeBase64Bytes } from './base64.js';
import { decodeQuotedPrintableBytes } from './qp.js';
import { decodeText } from './text.js';

export function decodeBase64(
  input: LettercoderInput,
  encoding?: undefined
): Uint8Array;
export function decodeBase64(input: LettercoderInput, encoding: string): string;
export function decodeBase64(
  input: LettercoderInput,
  encoding?: string
): Uint8Array | string;
export function decodeBase64(input: LettercoderInput, encoding?: string) {
  const bytes = decodeBase64Bytes(input);
  return encoding === undefined ? bytes : decodeText(bytes, encoding);
}

/**
 * Decodes Quoted-Printable (RFC 2045) bodies.
 * @param input
 * @param encoding Omit or pass undefined to return a Uint8Array.
 * @throws RangeError for an empty or unsupported encoding label.
 */
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: undefined
): Uint8Array;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding: string
): string;
export function decodeQuotedPrintable(
  input: LettercoderInput,
  encoding?: string | undefined
): string | Uint8Array;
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

/** Decode MIME transfer encoding only. Identity and unknown encodings pass through. */
export function decodeTransferEncoding(
  input: Uint8Array,
  transferEncoding?: string
): Uint8Array;
export function decodeTransferEncoding(
  input: LettercoderInput,
  transferEncoding: 'base64' | 'quoted-printable'
): Uint8Array;
export function decodeTransferEncoding(
  input: LettercoderInput,
  transferEncoding?: string
): LettercoderInput;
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

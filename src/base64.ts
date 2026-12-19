import { toByteArray } from 'base64-js';
import { codeAt, type LettercoderInput } from './input.js';

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const digits = new Int8Array(256).fill(-1);
for (let i = 0; i < alphabet.length; i++) digits[alphabet.charCodeAt(i)] = i;
digits[45] = 62; // URL-safe '-'
digits[95] = 63; // URL-safe '_'

function isWhitespace(code: number) {
  return code === 32 || (code >= 9 && code <= 13);
}

/** Size of a Base64 body after decoding, excluding whitespace and padding. */
export function base64DecodedLength(input: LettercoderInput): number {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    const code = codeAt(input, i);
    if (code === 61) break;
    if (isWhitespace(code)) continue;
    if (code > 127 && typeof input === 'string' && /\s/.test(input[i]))
      continue;
    count++;
  }
  return Math.floor((count * 3) / 4);
}

// Decode ASCII bytes directly, including subarray views and Node buffers.
function decodeByteInput(input: Uint8Array): Uint8Array {
  const output = new Uint8Array(base64DecodedLength(input));
  let bits = 0;
  let pending = 0;
  let written = 0;
  let padding = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input[i];
    if (isWhitespace(code)) continue;
    if (code === 61) {
      padding++;
      continue;
    }
    const digit = digits[code];
    if (padding || digit < 0) throw new SyntaxError('Invalid Base64 body');
    pending = (pending << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[written++] = pending >> bits;
    }
  }
  if (padding > 2 || bits !== padding * 2) {
    throw new SyntaxError('Invalid Base64 padding');
  }
  return output;
}

export function decodeBase64Bytes(raw: LettercoderInput): Uint8Array {
  if (typeof raw !== 'string') return decodeByteInput(raw);
  if (
    'fromBase64' in Uint8Array &&
    typeof Uint8Array.fromBase64 === 'function'
  ) {
    try {
      return Uint8Array.fromBase64(raw, { lastChunkHandling: 'strict' });
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }
  return toByteArray(raw.replace(/\s+/g, ''));
}

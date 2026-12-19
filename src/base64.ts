import { toByteArray } from 'base64-js';
import { decodeText } from './text.js';

export function decodeBase64Bytes(raw: string): Uint8Array {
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

export function decodeBase64(input: string, encoding?: undefined): Uint8Array;
export function decodeBase64(input: string, encoding: string): string;
export function decodeBase64(
  input: string,
  encoding?: string
): Uint8Array | string;
export function decodeBase64(input: string, encoding?: string) {
  const bytes = decodeBase64Bytes(input);
  return encoding === undefined ? bytes : decodeText(bytes, encoding);
}

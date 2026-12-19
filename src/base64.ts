import { toByteArray } from 'base64-js';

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

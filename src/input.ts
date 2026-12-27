// TypeScript 5.6 predates generic typed arrays. Newer compilers infer
// Uint8Array<ArrayBuffer> for freshly allocated bytes from this signature.
export type DecodedBytes = ReturnType<typeof Uint8Array.of>;

export type LettercoderInput = string | Uint8Array;

type Transfer = (this: ArrayBuffer, length: number) => ArrayBuffer;
const transfer = (ArrayBuffer.prototype as { transfer?: Transfer }).transfer;

/**
 * Return the first length bytes of a buffer this library allocated, in a
 * tightly sized buffer. Where supported, transferring releases the larger
 * buffer at once instead of keeping both alive until garbage collection.
 * The original view must not be used afterwards.
 */
export function shrink(bytes: DecodedBytes, length: number): DecodedBytes {
  if (length === bytes.length) return bytes;
  const buffer = bytes.buffer;
  if (
    typeof transfer === 'function' &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === buffer.byteLength
  )
    return new Uint8Array(transfer.call(buffer, length));
  return bytes.slice(0, length);
}

export function codeAt(input: LettercoderInput, index: number): number {
  return typeof input === 'string' ? input.charCodeAt(index) : input[index];
}

// Use the intrinsic brand getter so cross-realm views and Node buffers work
// without trusting an object's own Symbol.toStringTag or length.
const typedArray = Object.getPrototypeOf(Uint8Array.prototype);
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength'
)!.get!;

function isSharedBuffer(buffer: ArrayBufferLike): boolean {
  if (buffer instanceof ArrayBuffer) return false;
  try {
    arrayBufferByteLength.call(buffer);
    return false;
  } catch {
    return true;
  }
}

/**
 * Copy a SharedArrayBuffer-backed view into a private ArrayBuffer so browser
 * TextDecoder accepts it and multi-pass decoders see a stable snapshot.
 */
export function unsharedBytes(bytes: Uint8Array): Uint8Array {
  const buffer = Reflect.get(typedArray, 'buffer', bytes) as ArrayBufferLike;
  return isSharedBuffer(buffer) ? new Uint8Array(bytes) : bytes;
}

export function checkBytes(bytes: Uint8Array): void {
  if (
    !ArrayBuffer.isView(bytes) ||
    Reflect.get(typedArray, Symbol.toStringTag, bytes) !== 'Uint8Array' ||
    Reflect.get(typedArray, 'length', bytes) !== bytes.length
  )
    throw new TypeError('Expected a Uint8Array');
  // A detached or out-of-bounds view also reports zero length.
  if (!bytes.length) Uint8Array.prototype.values.call(bytes);
}

export function checkInput(input: LettercoderInput): void {
  if (typeof input !== 'string') checkBytes(input);
}

export function checkHeader(input: string): void {
  if (typeof input !== 'string')
    throw new TypeError('Expected a header string');
}

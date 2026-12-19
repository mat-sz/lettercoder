// TypeScript 5.6 predates generic typed arrays. Newer compilers infer
// Uint8Array<ArrayBuffer> for freshly allocated bytes from this signature.
export type DecodedBytes = ReturnType<typeof Uint8Array.of>;

export type LettercoderInput = string | Uint8Array;

export function codeAt(input: LettercoderInput, index: number): number {
  return typeof input === 'string' ? input.charCodeAt(index) : input[index];
}

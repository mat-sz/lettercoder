export type LettercoderInput = string | Uint8Array;

export function codeAt(input: LettercoderInput, index: number): number {
  return typeof input === 'string' ? input.charCodeAt(index) : input[index];
}

import type { LettercoderInput } from './input.js';

/** Incremental transfer decoder. Always call end() to validate and flush the tail. */
export interface BodyDecoder {
  write(chunk: LettercoderInput): Uint8Array<ArrayBuffer>;
  end(): Uint8Array<ArrayBuffer>;
}

interface DecoderState {
  decode(chunk: LettercoderInput, final: boolean): Uint8Array<ArrayBuffer>;
}

export function bodyDecoder(initial: DecoderState): BodyDecoder {
  let state: DecoderState | undefined = initial;
  function run(chunk: LettercoderInput, final: boolean) {
    if (!state) throw new Error('Decoder is closed');
    // Release buffered input on failure or completion.
    const current = state;
    state = undefined;
    const bytes = current.decode(chunk, final);
    if (!final) state = current;
    return bytes.length === bytes.buffer.byteLength ? bytes : bytes.slice();
  }
  return {
    write: chunk => run(chunk, false),
    end: () => run('', true),
  };
}

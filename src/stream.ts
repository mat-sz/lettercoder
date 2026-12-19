import type { LettercoderInput } from './input.js';
import { checkEncodedLength } from './policy.js';

/** Incremental transfer decoder. Always call end() to validate and flush the tail. */
export interface BodyDecoder {
  write(chunk: LettercoderInput): Uint8Array<ArrayBuffer>;
  end(): Uint8Array<ArrayBuffer>;
}

interface DecoderState {
  decode(chunk: LettercoderInput, final: boolean): Uint8Array<ArrayBuffer>;
}

export function bodyDecoder(
  initial: DecoderState,
  maximum = Infinity
): BodyDecoder {
  let state: DecoderState | undefined = initial;
  let consumed = 0;
  function run(chunk: LettercoderInput, final: boolean) {
    if (!state) throw new Error('Decoder is closed');
    // Release buffered input on failure or completion.
    const current = state;
    state = undefined;
    checkEncodedLength(chunk.length, maximum - consumed);
    const bytes = current.decode(chunk, final);
    consumed += chunk.length;
    if (!final) state = current;
    return bytes.length === bytes.buffer.byteLength ? bytes : bytes.slice();
  }
  return {
    write: chunk => run(chunk, false),
    end: () => run('', true),
  };
}

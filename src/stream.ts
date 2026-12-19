import {
  checkInput,
  type DecodedBytes,
  type LettercoderInput,
} from './input.js';
import { checkEncodedLength } from './policy.js';

/** Incremental transfer decoder. Always call end() to validate and flush the tail. */
export interface BodyDecoder {
  write(chunk: LettercoderInput): DecodedBytes;
  end(): DecodedBytes;
}

interface DecoderState {
  // Streaming implementations return tightly sized, independent buffers.
  decode(chunk: LettercoderInput, final: boolean, offset: number): DecodedBytes;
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
    checkInput(chunk);
    const length = chunk.length;
    checkEncodedLength(length, maximum, consumed);
    const bytes = current.decode(chunk, final, consumed);
    consumed += length;
    if (!final) state = current;
    return bytes;
  }
  return {
    write: chunk => run(chunk, false),
    end: () => run('', true),
  };
}

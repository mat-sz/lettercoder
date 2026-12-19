import {
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeQuotedPrintable,
  type BodyDecoder,
} from '../src/index.js';

// Deterministic generated cases exercise several chunk boundaries per input,
// including multiple partial escapes and mixtures of strings and byte views.
function randomSource() {
  let seed = 0x4c43;
  return (range: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * range);
  };
}

function outcome(run: () => Uint8Array) {
  try {
    return Array.from(run());
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError)
      return error.name;
    throw error;
  }
}

function incremental(
  decoder: BodyDecoder,
  input: string,
  random: (range: number) => number
) {
  const bytes: number[] = [];
  for (let i = 0; i < input.length;) {
    const length = 1 + random(7);
    const part = input.slice(i, i + length);
    bytes.push(
      ...decoder.write(random(2) ? part : new TextEncoder().encode(part))
    );
    i += length;
  }
  return Uint8Array.from([...bytes, ...decoder.end()]);
}

it.each([
  {
    name: 'Base64',
    create: createBase64Decoder,
    decode: decodeBase64,
    tokens: [
      'A',
      'Q',
      'YQ==',
      '!!',
      '_',
      '+',
      '/',
      '\t',
      '\n',
      '=',
      'YWJj',
      '-',
    ],
  },
  {
    name: 'quoted-printable',
    create: createQuotedPrintableDecoder,
    decode: decodeQuotedPrintable,
    tokens: [
      'A',
      '=41',
      '=fF',
      '=0',
      '\r',
      '\n',
      '=\r\n',
      '=\n',
      '=',
      '\t',
      ' ',
      'Z',
      '=  \r\n',
    ],
  },
])(
  'matches whole and streaming $name decoding for generated inputs',
  ({ create, decode, tokens }) => {
    const random = randomSource();
    for (let i = 0; i < 750; i++) {
      const input = Array.from(
        { length: random(25) },
        () => tokens[random(tokens.length)]
      ).join('');
      const options = {
        mode: i % 2 ? ('strict' as const) : ('permissive' as const),
        maxDecodedBytes: i % 3 ? random(25) : undefined,
      };
      const expected = outcome(() => decode(input, options));
      const actual = outcome(() => incremental(create(options), input, random));
      // A stream may hit its byte budget before a later malformed character
      // arrives. Both errors reject the input, but their precedence can differ.
      if (
        options.maxDecodedBytes !== undefined &&
        [expected, actual].every(
          result => result === 'SyntaxError' || result === 'DecodeLimitError'
        )
      )
        continue;
      expect({ input, options, result: actual }).toEqual({
        input,
        options,
        result: expected,
      });
    }
  }
);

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
    if (error instanceof SyntaxError) return 'SyntaxError';
    if (error instanceof RangeError) return error.name;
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

// These oracles work on entire strings using platform Base64 and line-based
// replacements. They share no parsing or validation code with the decoders.
function octets(value: string) {
  return Uint8Array.from(value, char => char.charCodeAt(0));
}

function referenceBase64(input: string, strict: boolean) {
  const clean = input
    .replace(/[\t-\r ]/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (!strict) return referenceSegments(clean);
  let decoded: string;
  try {
    decoded = atob(clean);
  } catch {
    throw new SyntaxError();
  }
  if (btoa(decoded) !== clean) throw new SyntaxError();
  return octets(decoded);
}

// Permissive decoding skips stray characters and treats each run of '='
// as the end of a segment. Each segment may omit its padding.
function referenceSegments(clean: string) {
  const data = clean.replace(/[^A-Za-z0-9+/=]/g, '');
  if (clean && !/[A-Za-z0-9+/]/.test(data)) throw new SyntaxError();
  let result = '';
  for (const segment of data.split(/=+/)) {
    if (!segment) continue;
    if (segment.length % 4 === 1) throw new SyntaxError();
    const padded = segment + '='.repeat((4 - (segment.length % 4)) % 4);
    let decoded: string;
    try {
      decoded = atob(padded);
    } catch {
      throw new SyntaxError();
    }
    if (btoa(decoded) !== padded) throw new SyntaxError();
    result += decoded;
  }
  return octets(result);
}

function referenceQP(input: string, strict: boolean) {
  const parts = input.split(/(\r?\n)/);
  let result = '';
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const ending = parts[i + 1] ?? '';
    const trimmed = raw.replace(/[ \t]+$/, '');
    // A final '=' without a line ending is a soft break in permissive mode.
    const soft = trimmed.endsWith('=') && (!!ending || !strict);
    const line = soft ? trimmed.slice(0, -1) : trimmed;
    if (
      strict &&
      (trimmed.length > 76 ||
        ending === '\n' ||
        /[^\t -~]|=(?![0-9A-F]{2})/.test(line))
    )
      throw new SyntaxError();
    result += line.replace(/=([\da-f]{2})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (!soft) result += ending;
  }
  return octets(result);
}

it.each([
  {
    name: 'Base64',
    reference: referenceBase64,
    create: createBase64Decoder,
    decode: decodeBase64,
    tokens: [
      'a',
      'Z',
      '/',
      '+',
      '-',
      '_',
      '!',
      ' ',
      '\r\n',
      '=',
      'YQ==',
      'YR==',
      'YWJj',
      'AA',
      'AA=',
    ],
  },
  {
    name: 'quoted-printable',
    reference: referenceQP,
    create: createQuotedPrintableDecoder,
    decode: decodeQuotedPrintable,
    tokens: [
      'A',
      'a',
      'Z',
      '\t',
      ' ',
      '\r',
      '\n',
      '\r\n',
      '=3D',
      '=fF',
      '=4',
      '=',
      '=\r\n',
      '= \t\r\n',
      'A'.repeat(74),
    ],
  },
])(
  'checks $name against an independent reference',
  ({ reference, create, decode, tokens }) => {
    const random = randomSource();
    for (let i = 0; i < 2000; i++) {
      const input = Array.from(
        { length: random(20) },
        () => tokens[random(tokens.length)]
      ).join('');
      const strict = i % 2 === 0;
      const expected = outcome(() => reference(input, strict));
      const options = {
        mode: strict ? ('strict' as const) : ('permissive' as const),
        maxDecodedBytes: Array.isArray(expected) ? expected.length : undefined,
      };
      const whole = outcome(() => decode(input, options));
      const stream = outcome(() => incremental(create(options), input, random));
      expect({ input, whole, stream }).toEqual({
        input,
        whole: expected,
        stream: expected,
      });
    }
  }
);

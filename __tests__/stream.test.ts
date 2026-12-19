import {
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeQuotedPrintable,
  type BodyDecoder,
} from '../src/index.js';

const encode = (input: string) => new TextEncoder().encode(input);

function join(chunks: Uint8Array<ArrayBuffer>[]) {
  const output = new Uint8Array(
    chunks.reduce((n, chunk) => n + chunk.length, 0)
  );
  let offset = 0;
  for (const chunk of chunks) {
    expect(chunk.byteLength).toBe(chunk.buffer.byteLength);
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function expectSplits(
  input: string,
  create: () => BodyDecoder,
  expected: Uint8Array
) {
  const bytes = encode('!' + input + '!');
  for (let i = 0; i <= input.length; i++) {
    const decoder = create();
    const prefix = bytes.subarray(1, 1 + i);
    const chunks = [
      decoder.write(prefix),
      decoder.write(''),
      decoder.write(input.slice(i)),
      decoder.end(),
    ];
    expect(join(chunks)).toEqual(expected);
  }
  const decoder = create();
  const chunks = Array.from(input, char => decoder.write(char));
  expect(join([...chunks, decoder.end()])).toEqual(expected);
}

describe('streaming bodies', () => {
  it.each(['', 'Y Q =\r\n= ', 'YWI=', 'YWFh-_8=', 'SGVs bG8g\nV29ybGQh'])(
    'decodes Base64 across every boundary in %j',
    input => {
      expect.hasAssertions();
      expectSplits(input, createBase64Decoder, decodeBase64(input));
    }
  );

  it.each([
    '',
    'A=',
    '=0',
    '=41=00=ff',
    'a=4Z=G=F ',
    'x=3D \t\r\ny',
    'a \t= \t\r\nb=\nc\r',
    '==\n=41= \rfoo',
    ' =0\r\n=F\r=AA\r\r\n',
    'a= 41 =\t \r\n=09=20\t ',
    '=F0=9F=\r\n=91=8D',
  ])('decodes quoted-printable across every boundary in %j', input => {
    expect.hasAssertions();
    expectSplits(
      input,
      createQuotedPrintableDecoder,
      decodeQuotedPrintable(input)
    );
  });

  it('emits complete data before the end and flushes undecided bytes', () => {
    const b = createBase64Decoder();
    const q = createQuotedPrintableDecoder();
    expect(b.write('YWJj')).toEqual(encode('abc'));
    expect(q.write('=61bc=')).toEqual(encode('abc'));
    expect(b.end()).toEqual(new Uint8Array());
    // A final '=' is a soft line break.
    expect(q.end()).toEqual(new Uint8Array());
    for (const decoder of [q, b]) {
      expect(() => decoder.write('')).toThrow(/closed/);
      expect(() => decoder.end()).toThrow(/closed/);
    }
  });

  it('does not retain mutable input or output views', () => {
    const q = createQuotedPrintableDecoder();
    const input = encode('abc=4');
    const first = q.write(input);
    input.fill(0);
    first.fill(0);
    expect(q.write('1')).toEqual(encode('A'));
    expect(q.write(new Uint8Array([0xff]))).toEqual(new Uint8Array([0xff]));
    expect(q.end().length).toBe(0);
  });

  it('defers long whitespace runs until their meaning is known', () => {
    const q = createQuotedPrintableDecoder();
    const padding = ' \t'.repeat(1024);
    for (let i = 0; i < 128; i++) expect(q.write(padding).length).toBe(0);
    expect(q.write('x')).toEqual(encode(padding.repeat(128) + 'x'));
    q.write('=' + padding);
    expect(q.write('\r').length).toBe(0);
    expect(q.write('\n').length).toBe(0);
    expect(q.end().length).toBe(0);
  });

  it.each(['A', 'AA', 'AAA', 'YQ='])(
    'strict mode rejects unfinished Base64 %j on end',
    input => {
      const decoder = createBase64Decoder({ mode: 'strict' });
      decoder.write(input);
      expect(() => decoder.end()).toThrow(SyntaxError);
      expect(() => decoder.write('A')).toThrow(/closed/);
    }
  );

  it.each([
    ['YQ=', 'A'],
    ['YQ==', '='],
    ['YR', '=='],
    ['YWJ', '='],
    ['YW', '!j'],
  ])(
    'strict mode rejects malformed Base64 split at %j + %j',
    (prefix, rest) => {
      const decoder = createBase64Decoder({ mode: 'strict' });
      decoder.write(prefix);
      expect(() => decoder.write(encode(rest))).toThrow(SyntaxError);
      expect(() => decoder.end()).toThrow(/closed/);
    }
  );

  it('rejects non-byte input even after a partial escape', () => {
    const decoder = createQuotedPrintableDecoder();
    decoder.write('=4');
    expect(() => decoder.write('Ċ')).toThrow(RangeError);
    expect(() => decoder.end()).toThrow(/closed/);
  });
});

it('preserves both tails around large dense quoted-printable chunks', () => {
  const count = 30000;
  const escaped = Array.from(
    { length: count / 24 },
    () => '=42'.repeat(24) + '=\r\n'
  ).join('');
  for (const maxDecodedBytes of [undefined, count + 2]) {
    const decoder = createQuotedPrintableDecoder({
      mode: 'strict',
      maxDecodedBytes,
    });
    const result = join([
      decoder.write('=4'),
      decoder.write(encode('1' + escaped + '= \t\r')),
      decoder.write('\n=4'),
      decoder.write('3'),
      decoder.end(),
    ]);
    expect(new TextDecoder().decode(result)).toBe(
      'A' + 'B'.repeat(count) + 'C'
    );
  }
});

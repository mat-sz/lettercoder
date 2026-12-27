import {
  base64DecodedLength,
  decodeBase64,
  decodeQuotedPrintable,
  decodeTransferEncoding,
  type LettercoderInput,
} from '../src/index.js';

const encode = (input: string) => new TextEncoder().encode(input);

describe('transfer encoding', () => {
  it.each([
    ['', []],
    [' Y Q =\r\n= ', [97]],
    ['YW I=\t', [97, 98]],
    ['YWJj', [97, 98, 99]],
    ['AP8=', [0, 255]],
    ['-_8=', [251, 255]],
    ['+/8=', [251, 255]],
  ] as const)('computes the output size and decodes %j', (input, expected) => {
    const view = encode('!!' + input + '!!').subarray(2, 2 + input.length);
    for (const raw of [input, view]) {
      expect(base64DecodedLength(raw)).toBe(expected.length);
      expect(decodeBase64(raw)).toEqual(new Uint8Array(expected));
      expect(decodeTransferEncoding(raw, ' Base64 ')).toEqual(
        new Uint8Array(expected)
      );
    }
  });

  it('preserves the string decoder signatures and optional charset', () => {
    for (const decoder of [decodeBase64, decodeQuotedPrintable]) {
      const oldBytes: (raw: string) => Uint8Array = decoder;
      const oldText: (raw: string, encoding: string) => string = decoder;
      const raw = decoder === decodeBase64 ? 'w6k=' : '=C3=A9';
      expect(oldText(raw, 'utf-8')).toBe('é');
      expect(oldBytes(raw)).toEqual(encode('é'));
      expect(decoder(encode(raw), 'utf-8')).toBe('é');
      expect(decoder(encode(raw), undefined)).toEqual(encode('é'));
    }
  });

  it('preserves literal octets and quoted-printable soft breaks in a byte view', () => {
    const input = new Uint8Array([
      0,
      255,
      ...encode('=00= \t\r\n=80=0D=0A'),
      0,
    ]).subarray(1, -1);
    const expected = new Uint8Array([255, 0, 128, 13, 10]);
    const result = decodeQuotedPrintable(input);
    expect(result).toEqual(expected);
    expect(result.buffer.byteLength).toBe(expected.length);
    expect(decodeTransferEncoding(input, 'Quoted-Printable')).toEqual(expected);
  });

  it.each([undefined, '7bit', '8bit', 'binary'])(
    'passes %s through unchanged',
    encoding => {
      const inputs: LettercoderInput[] = ['=41', new Uint8Array([0, 255, 1])];
      for (const input of inputs) {
        expect(decodeTransferEncoding(input, encoding)).toBe(input);
      }
    }
  );

  it('rejects unknown labels by default and passes them through on request', () => {
    const passThrough = { rejectUnknownTransferEncoding: false };
    for (const input of ['=41', new Uint8Array([0, 255, 1])]) {
      expect(() => decodeTransferEncoding(input, 'x-unknown')).toThrow(
        /Unsupported transfer encoding: x-unknown/
      );
      expect(decodeTransferEncoding(input, 'x-unknown', passThrough)).toBe(
        input
      );
    }
  });

  it('trims only ASCII MIME whitespace on transfer encoding labels', () => {
    expect(
      decodeTransferEncoding('YQ==', ' \t\r\nbase64\r\n\t ', { mode: 'strict' })
    ).toEqual(encode('a'));
    for (const label of [
      '\u00a0base64\u00a0',
      '\u00a0',
      '\ufeffbase64',
      '\u20287bit',
      '\vbase64',
    ]) {
      expect(() =>
        decodeTransferEncoding('YQ==', label, { mode: 'strict' })
      ).toThrow(/Unsupported transfer encoding/);
      expect(() => decodeTransferEncoding('YQ==', label)).toThrow(
        /Unsupported transfer encoding/
      );
    }
  });

  it('rejects non-ASCII 7bit input in strict mode', () => {
    for (const input of ['A\u0080', 'A\ud800', Uint8Array.of(65, 128)]) {
      expect(() =>
        decodeTransferEncoding(input, '7bit', { mode: 'strict' })
      ).toThrow(SyntaxError);
      expect(decodeTransferEncoding(input, '7bit')).toBe(input);
    }
    const ascii = Uint8Array.of(9, 13, 10, 65, 127);
    expect(decodeTransferEncoding(ascii, '7bit', { mode: 'strict' })).toBe(
      ascii
    );
  });

  it.each(['AA', 'A===', 'AA=A', 'ab!d'])(
    'strict mode rejects malformed Base64 bytes %j',
    raw => {
      expect(() => decodeBase64(encode(raw), { mode: 'strict' })).toThrow(
        SyntaxError
      );
    }
  );
});

it('returns browser-compatible buffers for allocating decoders', () => {
  const bytes = encode('YQ==');
  const results: Uint8Array<ArrayBuffer>[] = [
    decodeBase64(bytes),
    decodeQuotedPrintable('=61'),
    decodeTransferEncoding(bytes, 'base64'),
    decodeTransferEncoding('=61', 'quoted-printable'),
    decodeTransferEncoding(bytes, ' BASE64 '),
  ];
  expect(new Blob(results).size).toBe(5);
});

it('preserves the input type for identity transfers and narrows decoded labels', () => {
  const view = new Uint8Array(new SharedArrayBuffer(4));
  view.set(encode('YQ=='));
  const unchanged: Uint8Array<SharedArrayBuffer>[] = [
    decodeTransferEncoding(view),
    decodeTransferEncoding(view, undefined),
    decodeTransferEncoding(view, ' Binary '),
    decodeTransferEncoding(view, '7bit'),
    decodeTransferEncoding(view, '8BIT'),
  ];
  for (const result of unchanged) expect(result).toBe(view);

  const decoded: Uint8Array<ArrayBuffer>[] = [
    decodeBase64(view),
    decodeQuotedPrintable(view),
    decodeTransferEncoding(view, '\t Base64 \r\n'),
    decodeTransferEncoding('=61', 'Quoted-Printable'),
  ];
  // a, a, a, then YQ= because quoted-printable drops the final '='.
  expect(new Blob(decoded).size).toBe(6);

  function transfer(label: string | undefined) {
    return decodeTransferEncoding(view, label, {
      rejectUnknownTransferEncoding: false,
    });
  }
  const dynamic: typeof view | Uint8Array<ArrayBuffer> = transfer('x-custom');
  expect(dynamic).toBe(view);
  expect(transfer('base64')).toEqual(encode('a'));
});

describe('strict identity transfers', () => {
  const strict = { mode: 'strict' } as const;

  it.each(['7bit', '8bit', undefined, ' ', ''])(
    'enforces CRLF, octet and line limits for %j',
    label => {
      for (const value of ['\0', '\r', '\n', 'A\n\rB', 'A'.repeat(999)]) {
        for (const input of [value, encode(value)]) {
          expect(() => decodeTransferEncoding(input, label, strict)).toThrow(
            SyntaxError
          );
          expect(decodeTransferEncoding(input, label)).toBe(input);
          expect(decodeTransferEncoding(input, 'binary', strict)).toBe(input);
        }
      }
      const lines = 'A'.repeat(998) + '\r\n' + 'B'.repeat(998);
      expect(decodeTransferEncoding(lines, label, strict)).toBe(lines);
      expect(() => decodeTransferEncoding('Ā', label, strict)).toThrow(
        SyntaxError
      );
    }
  );

  it('uses the 7bit default unless 8bit is explicit', () => {
    for (const label of ['7bit', undefined, ' ', '']) {
      expect(() => decodeTransferEncoding('\xff', label, strict)).toThrow(
        SyntaxError
      );
    }
    expect(decodeTransferEncoding('\xff', '8bit', strict)).toBe('\xff');
  });
});

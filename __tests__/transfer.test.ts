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

  it.each([undefined, '7bit', '8bit', 'binary', 'x-unknown'])(
    'passes %s through unchanged',
    encoding => {
      const inputs: LettercoderInput[] = ['=41', new Uint8Array([0, 255, 1])];
      for (const input of inputs) {
        expect(decodeTransferEncoding(input, encoding)).toBe(input);
      }
    }
  );

  it.each(['AA', 'A===', 'AA=A', 'ab!d'])(
    'rejects malformed Base64 bytes %j',
    raw => {
      expect(() => decodeBase64(encode(raw))).toThrow(SyntaxError);
    }
  );
});

import {
  base64DecodedLength,
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeText,
  decodeTransferEncoding,
  encodeQuotedPrintable,
  isMimeWord,
} from '../src/index.js';

describe('runtime input validation', () => {
  const invalid = [
    null,
    undefined,
    0,
    false,
    {},
    [],
    { length: 1, 0: 65 },
    new ArrayBuffer(4),
    new DataView(new ArrayBuffer(8)),
    new Uint16Array(4),
    new Uint8ClampedArray(4),
    new Int8Array(2),
    Object.defineProperty(new Uint16Array(1), Symbol.toStringTag, {
      value: 'Uint8Array',
    }),
    Object.defineProperty(new Uint8Array(8), 'length', { value: 0 }),
  ];

  it('rejects unsupported views and array-like objects', () => {
    for (const value of invalid) {
      const input = value as Uint8Array;
      for (const convert of [
        decodeText,
        decodeBase64,
        decodeQuotedPrintable,
        encodeQuotedPrintable,
        base64DecodedLength,
      ])
        expect(() => convert(input)).toThrow(TypeError);
      for (const label of [
        'binary',
        '7bit',
        'base64',
        'quoted-printable',
        'unknown',
      ])
        expect(() => decodeTransferEncoding(input, label)).toThrow(TypeError);
    }
    expect(() => decodeText('abc' as unknown as Uint8Array)).toThrow(TypeError);
  });

  it('rejects non-string headers', () => {
    for (const value of [...invalid, new Uint8Array(0)]) {
      for (const decode of [isMimeWord, decodeMimeWord, decodeMimeWords])
        expect(() => decode(value as unknown as string)).toThrow(TypeError);
    }
  });

  it('closes streams on invalid input before the budget can become NaN', () => {
    for (const create of [createBase64Decoder, createQuotedPrintableDecoder]) {
      for (const value of invalid) {
        const d = create({ mode: 'strict', maxEncodedLength: 1 });
        expect(() => d.write(value as Uint8Array)).toThrow(TypeError);
        expect(() => d.write('AAAA')).toThrow(/closed/);
        expect(() => d.end()).toThrow(/closed/);
      }
    }
  });

  it('distinguishes empty views from detached views', () => {
    const bytes = new Uint8Array(4);
    expect(decodeBase64(bytes.subarray(0, 0))).toHaveLength(0);
    structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
    expect(() => decodeBase64(bytes)).toThrow(TypeError);
    expect(() => decodeQuotedPrintable(bytes)).toThrow(TypeError);
    expect(() => encodeQuotedPrintable(bytes)).toThrow(TypeError);
  });
});

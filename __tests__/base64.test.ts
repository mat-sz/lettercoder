import {
  DecodeSyntaxError,
  DecodeLimitError,
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
} from '../src/index.js';

describe('Base64 decoding', () => {
  it('decodes wrapped MIME bodies to bytes or text', () => {
    expect(decodeBase64(' \tAP\r\n8=\t ')).toEqual(new Uint8Array([0, 255]));
    expect(decodeBase64('SGVs bG8=', 'utf-8')).toBe('Hello');
    expect(decodeBase64('/A==', 'iso-8859-1')).toBe('ü');
  });

  it('accepts URL-safe body data but rejects it in encoded words', () => {
    expect(decodeBase64('-_8=')).toEqual(new Uint8Array([251, 255]));
    const word = '=?iso-8859-1?B?-_8=?=';
    expect(decodeMimeWord(word)).toBe(word);
  });

  it('supports runtimes without native Base64 decoding', () => {
    class LegacyBytes extends Uint8Array {}
    Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
    vi.stubGlobal('Uint8Array', LegacyBytes);
    try {
      expect(decodeBase64('SGVs\r\n bG8=', 'utf-8')).toBe('Hello');
      const bad = '=?utf-8?B?YQ==Yg==?=';
      expect(decodeMimeWords(`${bad} =?utf-8?B?Yw==?=`)).toBe(`${bad} c`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('isolates a native decoder failure to the affected MIME word', () => {
    const error = new TypeError('Base64 decoding failed');
    class BrokenBytes extends Uint8Array {}
    Object.defineProperty(BrokenBytes, 'fromBase64', {
      value() {
        throw error;
      },
    });
    vi.stubGlobal('Uint8Array', BrokenBytes);
    try {
      expect(() => decodeBase64('YQ==')).toThrow(error);
      const word = '=?utf-8?B?YQ==?=';
      expect(decodeMimeWord(word)).toBe(word);
      expect(decodeMimeWords(`${word} =?utf-8?Q?ok?=`)).toBe(`${word} ok`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Base64 validation', () => {
  it.each([
    '!!!!',
    'YW!j',
    'SGVs!!!!bG8=',
    'YQ==Yg==',
    'YWJj====',
    'Y===',
    'A',
    'AA',
    'AAA',
    'AA=A',
    'YQ=',
    'YR==',
    'YWJ=',
    'Y R = =',
    '___=',
    'A\x80AA',
  ])('strict mode rejects invalid data in both input forms %j', value => {
    expect(() => decodeBase64(value, { mode: 'strict' })).toThrow(SyntaxError);
    expect(() =>
      decodeBase64(new TextEncoder().encode(value), { mode: 'strict' })
    ).toThrow(SyntaxError);
  });

  it('rejects non-ASCII code units without truncating them to a digit', () => {
    expect(() => decodeBase64('AAAŁ', { mode: 'strict' })).toThrow(SyntaxError);
  });

  it('decodes whitespace-heavy URL-safe input into an exact-sized buffer', () => {
    const bytes = decodeBase64('- '.repeat(1024 * 1024));
    expect(bytes.byteLength).toBe(3 * 256 * 1024);
    expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
    expect(bytes.slice(-3)).toEqual(new Uint8Array([251, 239, 190]));
  });
});

it('selects the native URL-safe alphabet and still handles mixed input', () => {
  const native = vi
    .fn<() => Uint8Array>()
    .mockReturnValue(Uint8Array.of(251, 255));
  class Bytes extends Uint8Array {}
  Object.defineProperty(Bytes, 'fromBase64', { value: native });
  vi.stubGlobal('Uint8Array', Bytes);
  try {
    decodeBase64('-_8=', { mode: 'strict' });
    expect(native).toHaveBeenCalledWith('-_8=', {
      alphabet: 'base64url',
      lastChunkHandling: 'strict',
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(decodeBase64('+_8=', { mode: 'strict' })).toEqual(
    Uint8Array.of(251, 255)
  );
  expect(() => decodeBase64('-_9=', { mode: 'strict' })).toThrow(SyntaxError);
});

describe('bounded native Base64', () => {
  function outcome(
    input: string,
    maximum: number,
    mode: 'strict' | 'permissive'
  ) {
    try {
      const result = decodeBase64(input, { mode, maxDecodedBytes: maximum });
      return { bytes: [...result], capacity: result.buffer.byteLength };
    } catch (error) {
      if (error instanceof DecodeSyntaxError) return [error.code, error.offset];
      if (error instanceof DecodeLimitError)
        return [error.limit, error.maximum];
      throw error;
    }
  }

  it('matches the JS fallback near the limit, including invalid suffixes', () => {
    const cases = [
      'YQ==',
      'YQ== ',
      ' YQ== ',
      'YWJj\r\nZA==',
      '-_8=',
      '+_8=',
      'YQ',
      'YQ=',
      'YR==',
      'AAAA=',
      'YQ==A',
      'AAAA!',
      'AAAAAAA=',
      'AAAAA!',
      'AAAAA',
      'AAAA\v',
      '    ',
    ];
    const run = () =>
      cases.flatMap(input =>
        [0, 1, 2, 3, 4, 5].flatMap(maximum => [
          outcome(input, maximum, 'strict'),
          outcome(input, maximum, 'permissive'),
        ])
      );
    const expected = run();
    class LegacyBytes extends Uint8Array {}
    Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
    Object.defineProperty(LegacyBytes.prototype, 'setFromBase64', {
      value: undefined,
    });
    vi.stubGlobal('Uint8Array', LegacyBytes);
    try {
      expect(run()).toEqual(expected);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses a bounded destination and validates the unread suffix', () => {
    const native = vi.fn<
      (this: Uint8Array) => { read: number; written: number }
    >(function (this: Uint8Array) {
      expect(this.length).toBe(3);
      this.set([97, 98, 99]);
      return { read: 4, written: 3 };
    });
    class Bytes extends Uint8Array {}
    Object.defineProperty(Bytes.prototype, 'setFromBase64', { value: native });
    vi.stubGlobal('Uint8Array', Bytes);
    try {
      expect(outcome('YWJjAAAA', 3, 'strict')).toEqual(['maxDecodedBytes', 3]);
      expect(outcome('YWJj!!', 3, 'strict')).toEqual(['BASE64_DIGIT', 4]);
      expect(native).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

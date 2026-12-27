import {
  DecodeSyntaxError,
  base64DecodedLength,
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeText,
  decodeTransferEncoding,
  type DecodeOptions,
  type BodyDecoder,
} from '../src/index.js';

// Invalid byte sequences for a charset, reported without a byte position.
const CHARSET_DATA = expect.objectContaining({
  name: 'DecodeSyntaxError',
  code: 'CHARSET_DATA',
});

const strict = { mode: 'strict' } as const;
const permissive = { mode: 'permissive' } as const;
const encode = (s: string) => new TextEncoder().encode(s);

function stream(decoder: BodyDecoder, input: string, split: number) {
  return Uint8Array.from([
    ...decoder.write(input.slice(0, split)),
    ...decoder.write(encode(input.slice(split))),
    ...decoder.end(),
  ]);
}

describe('Base64 recovery', () => {
  it.each([
    ['SGVs!!!!bG8=', 'Hello'],
    ['SGVsbG8!', 'Hello'],
    ['S#G V!s bG8', 'Hello'],
    ['YQ', 'a'],
    ['YWI', 'ab'],
    ['Y Q =! =', 'a'],
  ])(
    'skips stray characters and accepts omitted padding in %j',
    (input, plain) => {
      const expected = encode(plain);
      for (const raw of [input, encode(input)]) {
        expect(base64DecodedLength(raw)).toBe(expected.length);
        expect(decodeBase64(raw)).toEqual(expected);
        expect(decodeBase64(raw, permissive)).toEqual(expected);
        expect(decodeBase64(raw, 'utf-8', permissive)).toBe(plain);
        expect(decodeTransferEncoding(raw, ' BASE64 ')).toEqual(expected);
        expect(() => decodeTransferEncoding(raw, 'base64', strict)).toThrow(
          SyntaxError
        );
      }
      for (let i = 0; i <= input.length; i++) {
        expect(stream(createBase64Decoder(), input, i)).toEqual(expected);
        expect(() => stream(createBase64Decoder(strict), input, i)).toThrow(
          SyntaxError
        );
      }
    }
  );

  it.each([
    ['AA==AAAA', [0, 0, 0, 0]],
    ['YQ==Yg==', [97, 98]],
    ['YQ=\r\nYg==\r\n', [97, 98]],
    ['YQ=', [97]],
    ['YWJj====', [97, 98, 99]],
    ['YWJj=YQ', [97, 98, 99, 97]],
  ])(
    'recovers padded segments in %j only in permissive mode',
    (input, expected) => {
      for (const options of [undefined, permissive]) {
        expect(decodeBase64(input, options)).toEqual(Uint8Array.from(expected));
        for (let i = 0; i <= input.length; i++)
          expect(stream(createBase64Decoder(options), input, i)).toEqual(
            Uint8Array.from(expected)
          );
      }
      expect(() => decodeBase64(input, strict)).toThrow(SyntaxError);
    }
  );

  it.each([
    '!!!!',
    'QU!D',
    'YR==',
    'YWJ=',
    'YR',
    'YWJ',
    'Y===',
    'A',
    'AA=A',
    'YQ==Y=',
    'YQ==YR==',
    '====',
  ])('rejects unrecoverable input %j in either mode', input => {
    for (const options of [undefined, permissive, strict]) {
      expect(() => decodeBase64(input, options)).toThrow(SyntaxError);
      expect(() => decodeBase64(encode(input), undefined, options)).toThrow(
        SyntaxError
      );
      for (let i = 0; i <= input.length; i++)
        expect(() => stream(createBase64Decoder(options), input, i)).toThrow(
          SyntaxError
        );
    }
  });

  it('uses the same validation without the native decoder', () => {
    class LegacyBytes extends Uint8Array {}
    Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
    vi.stubGlobal('Uint8Array', LegacyBytes);
    try {
      expect(decodeBase64('SGVs!!!!bG8=', 'utf-8')).toBe('Hello');
      expect(() => decodeBase64('YR==')).toThrow(SyntaxError);
      expect(() => decodeBase64('SGVs!!!!bG8=', strict)).toThrow(SyntaxError);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('quoted-printable policy', () => {
  it.each(['=GG', '=4Z', '=Z0', '=', '=4', '=4\r\n', '= 41', '= \rX', '=\t'])(
    'keeps malformed escapes by default and rejects them in strict mode for %j',
    input => {
      const expected = decodeQuotedPrintable(input);
      expect(decodeQuotedPrintable(input, permissive)).toEqual(expected);
      expect(() => decodeQuotedPrintable(input, strict)).toThrow(SyntaxError);
      expect(() =>
        decodeTransferEncoding(encode(input), 'quoted-printable', strict)
      ).toThrow(SyntaxError);
      for (let i = 0; i <= input.length; i++) {
        expect(stream(createQuotedPrintableDecoder(), input, i)).toEqual(
          expected
        );
        expect(() =>
          stream(createQuotedPrintableDecoder(strict), input, i)
        ).toThrow(SyntaxError);
      }
    }
  );

  it('accepts split valid escapes and soft breaks in strict mode', () => {
    const input = 'caf=C3= \t\r\n=A9=00';
    for (let i = 0; i <= input.length; i++)
      expect(stream(createQuotedPrintableDecoder(strict), input, i)).toEqual(
        encode('café\0')
      );
    expect(() => decodeQuotedPrintable(new Uint8Array([255]), strict)).toThrow(
      SyntaxError
    );
  });

  it('enforces quoted-printable physical line syntax in strict mode', () => {
    for (const input of ['=ff', 'a\nb', 'a\rb', '=\n', 'A'.repeat(77)]) {
      expect(() => decodeQuotedPrintable(input, strict)).toThrow(SyntaxError);
      for (let split = 0; split <= input.length; split++)
        expect(() =>
          stream(createQuotedPrintableDecoder(strict), input, split)
        ).toThrow(SyntaxError);
    }
    expect(decodeQuotedPrintable('A'.repeat(76) + '\r\n', strict)).toHaveLength(
      78
    );
  });

  it('reports the byte limit before an incomplete final escape', () => {
    const options = { mode: 'strict', maxDecodedBytes: 1 } as const;
    expect(() => decodeQuotedPrintable('4 =', options)).toThrow(
      expect.objectContaining({ name: 'DecodeLimitError' })
    );
    expect(() => createQuotedPrintableDecoder(options).write('4 =')).toThrow(
      expect.objectContaining({ name: 'DecodeLimitError' })
    );
    for (const input of ['4 =4a', '4 =\nX']) {
      expect(() => decodeQuotedPrintable(input, options)).toThrow(
        expect.objectContaining({ name: 'DecodeLimitError' })
      );
      expect(() =>
        stream(createQuotedPrintableDecoder(options), input, 3)
      ).toThrow(expect.objectContaining({ name: 'DecodeLimitError' }));
    }
    const longLower = 'A'.repeat(75) + '=aZ';
    const lengthError = expect.objectContaining({
      code: 'QP_LINE_LENGTH',
      offset: 76,
    });
    expect(() => decodeQuotedPrintable(longLower, strict)).toThrow(lengthError);
    expect(() =>
      stream(createQuotedPrintableDecoder(strict), longLower, 76)
    ).toThrow(lengthError);
  });

  it('never folds Unicode into the low byte', () => {
    for (const options of [undefined, permissive, strict]) {
      expect(() => decodeQuotedPrintable('čĊ', options)).toThrow(RangeError);
      expect(() => createQuotedPrintableDecoder(options).write('😀')).toThrow(
        RangeError
      );
    }
  });
});

describe('charset and header policy', () => {
  it('propagates fatal charset validation through both body decoders', () => {
    const bytes = new Uint8Array([128, 255]);
    expect(decodeText(bytes, 'ascii')).toBe('��');
    expect(() => decodeText(bytes, 'US-ASCII', strict)).toThrow(CHARSET_DATA);
    expect(() =>
      decodeText(bytes, 'ascii', { ...permissive, fatal: true })
    ).toThrow(CHARSET_DATA);
    expect(() =>
      decodeText(bytes, 'x-unknown', { ...strict, fallbackEncoding: 'ascii' })
    ).toThrow(CHARSET_DATA);
    expect(() => decodeBase64('gP8=', 'us-ascii', strict)).toThrow(
      CHARSET_DATA
    );
    expect(() => decodeQuotedPrintable('=FF', 'ASCII', strict)).toThrow(
      CHARSET_DATA
    );
    expect(decodeBase64('gP8=', 'us-ascii')).toBe('��');
  });

  it.each([
    '=?utf-8?Q?=0D=0ABcc=3A_a?=',
    '=?utf-8?B?DQo=?=',
    '=?utf-16le?Q?=0A=00?=',
    '=?utf-8?Q?=00?=',
    '=?utf-8?Q?=C2=85?=',
    '=?utf-8?Q?=E2=80=A8?=',
  ])('preserves unsafe words and rejects them in strict mode for %j', word => {
    expect(decodeMimeWord(word)).toBe(word);
    expect(
      decodeMimeWords('=?ascii?Q?ok?= ' + word + ' =?ascii?Q?end?=', permissive)
    ).toBe('ok ' + word + ' end');
    expect(() => decodeMimeWord(word, strict)).toThrow(SyntaxError);
    expect(() =>
      decodeMimeWords(word, { ...strict, unsafeControls: 'allow' })
    ).toThrow(SyntaxError);
  });

  it('blocks line breaks split across words and checks raw text in strict mode', () => {
    const input = '=?ascii?Q?=0D?= =?utf-8?B?Cg==?=';
    expect(decodeMimeWords(input)).toBe(input);
    expect(decodeMimeWords(input, { unsafeControls: 'allow' })).toBe('\r\n');
    expect(() => decodeMimeWords('plain\r\nBcc: other', strict)).toThrow(
      SyntaxError
    );
    expect(() => decodeMimeWords('=?ascii?Q?ok?=\nBcc: other', strict)).toThrow(
      SyntaxError
    );
    expect(
      decodeMimeWords('=?utf-16le?Q?A=00?=\r\n =?ascii?Q?B?=', strict)
    ).toBe('AB');
  });

  it('can reject unsafe plain header text while recovering malformed words', () => {
    const options = { unsafeControls: 'preserve' } as const;
    expect(decodeMimeWords('=?unknown?Q?bad?= okay', options)).toBe(
      '=?unknown?Q?bad?= okay'
    );
    expect(() => decodeMimeWords('subject\r\nBcc: other', options)).toThrow(
      SyntaxError
    );
    expect(() => decodeMimeWord('subject\u2028next', options)).toThrow(
      SyntaxError
    );
  });

  it.each([
    ['=?ascii?Q?=FF?=', CHARSET_DATA],
    ['=?utf-8?B?YR==?=', SyntaxError],
    ['=?utf-8?Q?=ZZ?=', SyntaxError],
    ['=?unknown?Q?hello?=', RangeError],
  ] as const)(
    'preserves undecodable words by default and reports them in strict mode for %j',
    (input, error) => {
      expect(decodeMimeWords(input)).toBe(input);
      expect(() => decodeMimeWords(input, strict)).toThrow(error);
    }
  );

  it('rejects an unknown policy', () => {
    const options = { mode: 'typo' } as unknown as DecodeOptions;
    expect(() => decodeBase64('YQ==', options)).toThrow(TypeError);
    expect(() => decodeMimeWords('plain', options)).toThrow(TypeError);
  });
});

it('honors policy with nullable charset metadata and identity labels', () => {
  for (const decode of [decodeBase64, decodeQuotedPrintable]) {
    expect(() => decode('AAAA', null, { maxDecodedBytes: 0 })).toThrow(
      RangeError
    );
    expect(() => decode('=GG', null, strict)).toThrow(SyntaxError);
    expect(decode('AAAA', null)).toEqual(decode('AAAA'));
  }
  for (const label of ['binary', '7bit', 'other', undefined]) {
    expect(() =>
      decodeTransferEncoding('abc', label, {
        mode: 'typo',
      } as unknown as DecodeOptions)
    ).toThrow(TypeError);
  }
});

it('reports the first Base64 error consistently across every split', () => {
  for (const [input, mode] of [
    ['YQ==Y=', 'permissive'],
    ['Y=AAAA', 'permissive'],
    ['YR==AAAA', 'permissive'],
    ['YQ==!', 'strict'],
    ['!!YQ==', 'strict'],
    ['YQ=YQ', 'strict'],
  ] as const) {
    const options = { mode, maxDecodedBytes: 1 };
    expect(() => decodeBase64(input, options)).toThrow(SyntaxError);
    for (let i = 0; i <= input.length; i++)
      expect(() => stream(createBase64Decoder(options), input, i)).toThrow(
        SyntaxError
      );
  }
});

it('uses MIME whitespace in strict mode and recovers alternate separators by default', () => {
  const q = '=?ascii?Q?A?=';
  for (const gap of ['\u00a0', '\u2003', '\ufeff', '\n ']) {
    expect(decodeMimeWords(q + gap + q)).toBe(
      gap === '\n ' ? 'AA' : 'A' + gap + 'A'
    );
    expect(() => decodeMimeWords(q + gap + q, strict)).toThrow(SyntaxError);
  }
  expect(decodeMimeWords(q + ' \r\n\t' + q, strict)).toBe('AA');
  expect(decodeMimeWords('plain\u00a0text ' + q, strict)).toBe(
    'plain\u00a0text A'
  );
});

describe('JavaScript option validation', () => {
  it('prevents malformed metadata from taking precedence over a limit', () => {
    for (const decode of [decodeBase64, decodeQuotedPrintable]) {
      for (const charset of [{}, [], 123, false, { mode: 'permissive' }]) {
        expect(() =>
          decode('AAAA', charset as string, { maxDecodedBytes: 0 })
        ).toThrow(TypeError);
      }
    }
  });

  it.each([null, 'false', 0, {}, []])(
    'rejects invalid flags %j before decoding',
    value => {
      for (const name of [
        'rejectBidiControls',
        'allowOverlongWords',
        'unsafeControls',
        'onBidiControl',
        'fallbackEncoding',
      ]) {
        const options = {
          [name]:
            name === 'fallbackEncoding' && typeof value === 'string'
              ? null
              : value,
        };
        expect(() => decodeMimeWords('plain\r\nnext', options)).toThrow(
          TypeError
        );
        expect(() => decodeMimeWord('plain', options)).toThrow(TypeError);
      }
      const options = {
        rejectUnknownTransferEncoding: value as unknown as boolean,
      };
      expect(() => createBase64Decoder(options)).toThrow(TypeError);
      expect(() => createQuotedPrintableDecoder(options)).toThrow(TypeError);
      expect(() => decodeTransferEncoding('', 'base64', options)).toThrow(
        TypeError
      );
      expect(() =>
        decodeText(new Uint8Array(), 'utf-8', {
          fatal: value as unknown as boolean,
        })
      ).toThrow(TypeError);
    }
  );

  it('escapes controls and caps labels in errors', () => {
    const label = 'x\r\n\u202e' + 'a'.repeat(1024);
    for (const run of [
      () => decodeTransferEncoding('', label, strict),
      () => decodeText(new Uint8Array(), label),
      () =>
        decodeText(new Uint8Array(), 'unknown', { fallbackEncoding: label }),
    ]) {
      expect(run).toThrow(/x\\u000d\\u000a\\u202e[a]{60}\.\.\.$/);
    }
  });
});

describe('syntax diagnostics', () => {
  it('reports the cumulative input offset, including end of stream', () => {
    const b = createBase64Decoder(strict);
    b.write('YWJj');
    expect(() => b.write('AA!')).toThrow(
      expect.objectContaining({
        name: 'DecodeSyntaxError',
        code: 'BASE64_DIGIT',
        source: 'input',
        offset: 6,
      })
    );
    const q = createQuotedPrintableDecoder(strict);
    q.write('=41\r\n');
    q.write('=A');
    expect(() => q.end()).toThrow(
      expect.objectContaining({ code: 'QP_INCOMPLETE', offset: 7 })
    );
    expect(() => decodeTransferEncoding('ok\0', '7bit', strict)).toThrow(
      expect.objectContaining({ code: 'INVALID_7BIT', offset: 2 })
    );
  });

  it('distinguishes encoded word starts from decoded header indices', () => {
    expect(() => decodeMimeWords('😀 =?bad', strict)).toThrow(
      expect.objectContaining({ code: 'MIME_WORD', offset: 3, source: 'input' })
    );
    expect(() => decodeMimeWords('=?ascii?Q?A?= \u202e')).toThrow(
      expect.objectContaining({
        code: 'HEADER_BIDI',
        offset: 2,
        source: 'output',
      })
    );
    expect(() => decodeMimeWord('=?bad', strict)).toThrow(DecodeSyntaxError);
    expect(() => decodeMimeWord('=?bad', strict)).toThrow(SyntaxError);
    expect(() =>
      decodeMimeWords('=?utf-8?Q?ok?= =?utf-8?Q?=0A?=', {
        mode: 'permissive',
        unsafeControls: 'reject',
      })
    ).toThrow(
      expect.objectContaining({
        code: 'HEADER_CONTROL',
        offset: 15,
        source: 'input',
      })
    );
    expect(() =>
      decodeMimeWords('=?utf-8?Q?=E2=80?= =?utf-8?Q?=A8?=', {
        mode: 'permissive',
        unsafeControls: 'reject',
      })
    ).toThrow(
      expect.objectContaining({
        code: 'HEADER_CONTROL',
        offset: 0,
        source: 'input',
      })
    );
    expect(decodeMimeWord('plain\u00a0=?utf-8?Q?A?=', strict)).toBe(
      'plain\u00a0=?utf-8?Q?A?='
    );
    expect(
      decodeMimeWord('plain\u00a0=?utf-8?Q?A?=', {
        ...strict,
        maxMimeWords: Infinity,
      })
    ).toBe('plain\u00a0=?utf-8?Q?A?=');
    expect(() =>
      decodeMimeWord('=?utf-8?Q?A?=\u00a0=?utf-8?Q?B?=', strict)
    ).toThrow(expect.objectContaining({ code: 'MIME_WORD', offset: 0 }));
  });
});

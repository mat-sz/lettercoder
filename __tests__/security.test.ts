import {
  DecodeLimitError,
  DecodeSyntaxError,
  createBase64Decoder,
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeText,
  decodeTransferEncoding,
  type MimeWordOptions,
} from '../src/index.js';

const MiB = 1024 * 1024;

describe('inherited options', () => {
  const polluted: Record<string, unknown> = {
    mode: 'permissive',
    unsafeControls: 'allow',
    allowUnsafeControls: true,
    rejectBidiControls: false,
    rejectInvisibleCharacters: false,
    allowOverlongWords: true,
    fallbackEncoding: 'utf-8',
    allowedCharsets: ['utf-8'],
    maxDecodedBytes: 1,
    maxEncodedLength: 1,
    maxHeaderLength: 1,
    maxMimeWords: 0,
    rejectUnknownTransferEncoding: false,
    fatal: true,
  };

  function withPollution(run: () => void) {
    const prototype = Object.prototype as Record<string, unknown>;
    for (const [key, value] of Object.entries(polluted)) prototype[key] = value;
    try {
      run();
    } finally {
      for (const key of Object.keys(polluted)) delete prototype[key];
    }
  }

  it('ignores a polluted Object.prototype in header options', () => {
    withPollution(() => {
      const crlf = '=?utf-8?q?a=0D=0Ab?=';
      // Without the fix, an inherited unsafeControls: 'allow' returns "a\r\nb".
      expect(decodeMimeWords(crlf, {})).toBe(crlf);
      expect(decodeMimeWord(crlf, {})).toBe(crlf);
      expect(() => decodeMimeWords('x\u202ey', {})).toThrow(DecodeSyntaxError);
      const long = '=?utf-8?q?' + 'a'.repeat(80) + '?=';
      expect(decodeMimeWords(long, {})).toBe(long);
      expect(decodeMimeWords('=?x-unknown?q?a?=', {})).toBe(
        '=?x-unknown?q?a?='
      );
      expect(decodeMimeWords('=?latin1?q?=E9?=', {})).toBe('é');
    });
  });

  it('ignores a polluted Object.prototype in body options', () => {
    withPollution(() => {
      expect(decodeBase64('YWJj', {})).toEqual(new Uint8Array([97, 98, 99]));
      expect(decodeQuotedPrintable('=FF', 'utf-8', {})).toBe('�');
      expect(() => decodeTransferEncoding('x', 'x-unknown', {})).toThrow(
        /Unsupported transfer encoding/
      );
      expect(decodeText(new Uint8Array([0xe9]), 'latin1', {})).toBe('é');
    });
  });

  it('reads only own properties, including from Object.create chains', () => {
    const base: MimeWordOptions = { unsafeControls: 'allow' };
    const derived = Object.create(base) as MimeWordOptions;
    expect(decodeMimeWords('=?utf-8?q?a=0Ab?=', derived)).toBe(
      '=?utf-8?q?a=0Ab?='
    );
    expect(decodeMimeWords('=?utf-8?q?a=0Ab?=', base)).toBe('a\nb');
  });
});

describe('invisible characters in headers', () => {
  const zwsp = '=?utf-8?q?pay=E2=80=8Bpal?=';
  const reject = { rejectInvisibleCharacters: true };

  it('allows them by default, including emoji sequences', () => {
    expect(decodeMimeWords(zwsp)).toBe('pay\u200bpal');
    // Man, ZWJ, woman, ZWJ, girl. ZWJ is not rejected.
    const family = '=?utf-8?B?8J+RqOKAjfCfkanigI3wn5Gn?=';
    expect(decodeMimeWords(family, reject)).toBe('👨\u200d👩\u200d👧');
  });

  it.each([
    ['zero-width space', zwsp, 3, 0x200b],
    ['soft hyphen', '=?utf-8?q?a=C2=ADb?=', 1, 0xad],
    ['byte order mark', '=?utf-8?q?a=EF=BB=BFb?=', 1, 0xfeff],
    ['tag character', '=?utf-8?q?a=F3=A0=80=81?=', 1, 0xe0001],
    ['raw word joiner', 'a\u2060b', 1, 0x2060],
  ])('rejects a %s on request', (_name, input, index, codePoint) => {
    expect(() => decodeMimeWords(input, reject)).toThrow(
      expect.objectContaining({
        code: 'HEADER_INVISIBLE',
        offset: index,
        source: 'output',
      })
    );
    const seen: [number, number][] = [];
    decodeMimeWords(input, {
      onInvisibleCharacter: (point, at) => seen.push([point, at]),
    });
    expect(seen).toEqual([[codePoint, index]]);
  });

  it('leaves bidi controls to the bidi policy', () => {
    expect(() => decodeMimeWords('a\u200fb', reject)).toThrow(
      expect.objectContaining({ code: 'HEADER_BIDI' })
    );
    expect(
      decodeMimeWords('a\u200fb', { ...reject, rejectBidiControls: false })
    ).toBe('a\u200fb');
  });

  it('validates the new options', () => {
    expect(() =>
      decodeMimeWords('a', {
        rejectInvisibleCharacters: 'yes' as unknown as boolean,
      })
    ).toThrow(TypeError);
    expect(() =>
      decodeMimeWords('a', {
        onInvisibleCharacter: 1 as unknown as () => void,
      })
    ).toThrow(TypeError);
  });
});

describe('charset conversion errors', () => {
  it('reports invalid bytes as DecodeSyntaxError with the platform cause', () => {
    let error: unknown;
    try {
      decodeQuotedPrintable('=FF', 'utf-8', { mode: 'strict' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DecodeSyntaxError);
    expect(error).toBeInstanceOf(SyntaxError);
    expect(error).toMatchObject({ code: 'CHARSET_DATA', offset: 0 });
    expect((error as DecodeSyntaxError).cause).toBeInstanceOf(TypeError);
  });

  it('points to the failing MIME word in strict mode', () => {
    const input = 'ok =?utf-8?q?=FF?=';
    expect(() => decodeMimeWords(input, { mode: 'strict' })).toThrow(
      expect.objectContaining({ code: 'CHARSET_DATA', offset: 3 })
    );
    expect(decodeMimeWords(input)).toBe(input);
  });

  it('keeps unsupported charsets as RangeError', () => {
    expect(() =>
      decodeMimeWords('=?x-unknown?q?a?=', { mode: 'strict' })
    ).toThrow(RangeError);
    expect(() => decodeText(new Uint8Array(), 'x-unknown')).toThrow(RangeError);
  });
});

describe('allowed charsets', () => {
  const latin1 = new Uint8Array([0xe9]);

  it('limits body text decoding to the listed encodings', () => {
    const options = { allowedCharsets: ['utf-8', 'latin1'] };
    expect(decodeText(latin1, 'iso-8859-1', options)).toBe('é');
    expect(decodeText(latin1, 'windows-1252', options)).toBe('é');
    expect(() => decodeText(latin1, 'iso-2022-jp', options)).toThrow(
      /Disallowed encoding: iso-2022-jp/
    );
    expect(() => decodeText(latin1, 'x-unknown', options)).toThrow(
      /Unsupported encoding/
    );
    expect(
      decodeText(latin1, 'koi8-r', { ...options, fallbackEncoding: 'latin1' })
    ).toBe('é');
    expect(decodeBase64('6Q==', 'latin1', options)).toBe('é');
  });

  it('applies to the UTF-8 default for a missing charset', () => {
    const options = { allowedCharsets: ['us-ascii'] };
    expect(() => decodeText(new Uint8Array([65]), undefined, options)).toThrow(
      /Disallowed encoding: utf-8/
    );
    expect(() => decodeText(new Uint8Array([65]), '', options)).toThrow(
      /Disallowed encoding: utf-8/
    );
    expect(() =>
      decodeText(new Uint8Array([65]), 'x-unknown', { fallbackEncoding: '' })
    ).toThrow(/Unsupported encoding:/);
    expect(() =>
      decodeText(new Uint8Array([65]), undefined, { fallbackEncoding: '' })
    ).toThrow(/Unsupported encoding:/);
    expect(decodeText(new Uint8Array([65]), 'ascii', options)).toBe('A');
    expect(
      decodeText(new Uint8Array([0, 65]), 'utf-16', {
        allowedCharsets: ['UTF-16'],
      })
    ).toBe('A');
  });

  it('preserves or rejects disallowed MIME words', () => {
    const options = { allowedCharsets: ['utf-8'] };
    const word = '=?iso-2022-jp?B?GyRCJEIbKEI=?=';
    expect(decodeMimeWords(word + ' =?UTF-8?q?ok?=', options)).toBe(
      word + ' ok'
    );
    expect(() => decodeMimeWords(word, { ...options, mode: 'strict' })).toThrow(
      /Disallowed MIME charset/
    );
    expect(() =>
      decodeMimeWords(word, {
        ...options,
        mode: 'strict',
        fallbackEncoding: 'x-typo',
      })
    ).toThrow(/Unsupported MIME charset/);
    expect(() =>
      decodeMimeWords('=?x-unknown?q?a?=', { ...options, mode: 'strict' })
    ).toThrow(/Unsupported MIME charset/);
  });

  it('validates the list', () => {
    expect(() =>
      decodeText(latin1, 'latin1', {
        allowedCharsets: 'latin1' as unknown as string[],
      })
    ).toThrow(TypeError);
    expect(() =>
      decodeText(latin1, 'latin1', {
        allowedCharsets: [1] as unknown as string[],
      })
    ).toThrow(TypeError);
    expect(() =>
      decodeMimeWords('a', { allowedCharsets: ['x-unknown'] })
    ).toThrow(/Unsupported encoding in allowedCharsets/);
  });
});

describe('default limits', () => {
  it('limits headers to 8192 code units and 128 candidate words', () => {
    expect(() => decodeMimeWords('a'.repeat(8193))).toThrow(
      expect.objectContaining({ limit: 'maxHeaderLength', maximum: 8192 })
    );
    expect(() => decodeMimeWord(' =?'.repeat(129))).toThrow(
      expect.objectContaining({ limit: 'maxMimeWords', maximum: 128 })
    );
    const unlimited = { maxHeaderLength: Infinity, maxMimeWords: Infinity };
    expect(decodeMimeWords('=?utf-8?q?a?= '.repeat(1000), unlimited)).toBe(
      'a'.repeat(1000) + ' '
    );
  });

  it('limits bodies to 16 MiB decoded and 24 MiB encoded', () => {
    const decoded = new Uint8Array(16 * MiB + 1);
    expect(() => decodeTransferEncoding(decoded, 'binary')).toThrow(
      expect.objectContaining({ limit: 'maxDecodedBytes', maximum: 16 * MiB })
    );
    const encoded = new Uint8Array(24 * MiB + 1);
    expect(() => decodeTransferEncoding(encoded, 'binary')).toThrow(
      expect.objectContaining({ limit: 'maxEncodedLength', maximum: 24 * MiB })
    );
    const unlimited = { maxDecodedBytes: Infinity, maxEncodedLength: Infinity };
    expect(decodeTransferEncoding(encoded, 'binary', unlimited)).toBe(encoded);
  });

  it('applies the decoded limit cumulatively to streaming decoders', () => {
    const quads = Math.floor((16 * MiB) / 3) + 1;
    const body = 'AAAA'.repeat(quads);
    expect(() => createBase64Decoder().write(body)).toThrow(DecodeLimitError);
    const stream = createBase64Decoder({ maxDecodedBytes: Infinity });
    expect(stream.write(body)).toHaveLength(quads * 3);
  });
});

describe('invisible characters that real text uses', () => {
  const reject = { rejectInvisibleCharacters: true };

  it.each([
    ['heart emoji', '❤\ufe0f'],
    ['skin tone and ZWJ', '👩🏽\u200d💻'],
    ['rainbow flag', '🏳\ufe0f\u200d🌈'],
    ['couple with heart', '👩\u200d❤\ufe0f\u200d👩'],
    ['keycap', '1\ufe0f\u20e3'],
    [
      'Scotland flag',
      '🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}',
    ],
    [
      'numeric subdivision flag',
      '🏴\u{e006a}\u{e0070}\u{e0031}\u{e0033}\u{e007f}',
    ],
    ['Persian ZWNJ', 'می\u200cخواهم'],
    ['vocalized Persian ZWNJ', 'م\u0650\u200cخواهم'],
    ['Devanagari ZWJ', 'क्\u200dष'],
    ['Mongolian FVS', '\u1820\u180b'],
    ['ideographic variation selector', '葛\u{e0100}'],
    ['CJK standardized variation selector', '葛\ufe00'],
  ])('allows a %s', (_name, text) => {
    expect(decodeMimeWords(text, reject)).toBe(text);
  });

  it.each([
    ['ZWJ between Latin letters', 'pay\u200dpal', 3],
    ['ZWNJ between Latin letters', 'pay\u200cpal', 3],
    ['ZWJ after a digit', 'pay1\u200dpal', 4],
    ['variation selector after a Latin letter', 'pay\ufe0fpal', 3],
    ['leading joiner', '\u200dpaypal', 0],
    ['tags without a flag', 'a\u{e0041}\u{e0042}', 1],
    ['tags without a cancel tag', '🏴\u{e0067}\u{e0062}', 2],
    [
      'tag smuggling with ASCII spaces and uppercase',
      '🏴\u{e0048}\u{e0069}\u{e0020}\u{e0021}\u{e007f}',
      2,
    ],
    [
      'overlong lowercase tag sequence',
      '🏴\u{e0061}\u{e0062}\u{e0063}\u{e0064}\u{e0065}\u{e0066}\u{e0067}\u{e007f}',
      2,
    ],
    ['short 2-tag sequence', '🏴\u{e0067}\u{e0062}\u{e007f}', 2],
    ['chained VS16 after emoji', '❤\ufe0f\ufe0f', 2],
    ['ZWNJ after emoji', '❤\u200c', 1],
    ['ZWNJ after emoji VS16', '❤\ufe0f\u200c', 2],
    ['Mongolian FVS after emoji', '❤\u180b', 1],
    ['chained Mongolian FVS', '\u1820\u180b\u180b', 2],
    ['IVS after emoji', '❤\u{e0100}', 1],
    ['chained IVS after Han', '葛\u{e0100}\u{e0100}', 3],
    ['dangling ZWJ after emoji', '👨\u200d', 2],
    ['emoji ZWJ before Latin text', '👨\u200dpaypal', 2],
    ['double ZWJ between emoji', '👨\u200d\u200d👩', 2],
    ['ZWJ after Cyrillic homoglyph', 'p\u0430\u200dypal', 2],
    ['ZWNJ after Cyrillic homoglyph', 'p\u0430\u200cypal', 2],
    ['Mongolian FVS after Cyrillic homoglyph', '\u0430\u180b', 1],
    ['ZWNJ after Greek homoglyph', 'p\u03b1\u200cypal', 2],
    ['consecutive ZWNJ in Persian', 'می\u200c\u200cخواهم', 3],
    ['Hangul filler', 'a\u3164b', 1],
  ])('rejects a %s', (_name, text, index) => {
    expect(() => decodeMimeWords(text, reject)).toThrow(
      expect.objectContaining({ code: 'HEADER_INVISIBLE', offset: index })
    );
  });
});

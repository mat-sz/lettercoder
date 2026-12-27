import {
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeText,
} from '../src/index.js';

// WHATWG encoding labels, several per encoding.
const LABELS = [
  'latin1',
  'iso-8859-1',
  'l1',
  'cp1252',
  'windows-1252',
  'ascii',
  'us-ascii',
  'iso8859-2',
  'iso-8859-2',
  'l2',
  'iso_8859-2',
  'csisolatin2',
  'iso-ir-101',
  'koi8-r',
  'koi',
  'koi8',
  'cskoi8r',
  'koi8-u',
  'koi8-ru',
  'macintosh',
  'mac',
  'x-mac-roman',
  'csmacintosh',
  'gbk',
  'gb2312',
  'chinese',
  'csgb2312',
  'iso-ir-58',
  'x-gbk',
  'gb18030',
  'big5',
  'big5-hkscs',
  'cn-big5',
  'csbig5',
  'x-x-big5',
  'euc-jp',
  'cseucpkdfmtjapanese',
  'x-euc-jp',
  'iso-2022-jp',
  'csiso2022jp',
  'shift_jis',
  'sjis',
  'ms_kanji',
  'csshiftjis',
  'ms932',
  'windows-31j',
  'x-sjis',
  'euc-kr',
  'cseuckr',
  'csksc56011987',
  'iso-ir-149',
  'korean',
  'ks_c_5601-1987',
  'ks_c_5601-1989',
  'ksc5601',
  'ksc_5601',
  'windows-949',
  'utf-16be',
  'utf-16le',
  'unicodefffe',
  'unicode',
  'ucs-2',
  'csunicode',
  'iso-10646-ucs-2',
  'unicodefeff',
  'x-user-defined',
  'ibm866',
  '866',
  'cp866',
  'csibm866',
  'iso-8859-3',
  'iso-8859-4',
  'iso-8859-5',
  'iso-8859-6',
  'iso-8859-7',
  'iso-8859-8',
  'iso-8859-8-i',
  'iso-8859-10',
  'iso-8859-13',
  'iso-8859-14',
  'iso-8859-15',
  'iso-8859-16',
  'windows-874',
  'windows-1250',
  'windows-1251',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'x-mac-cyrillic',
  'cp1250',
  'cp1251',
  'cp1253',
  'cp1254',
  'cp1255',
  'cp1256',
  'cp1257',
  'cp1258',
  'x-cp1250',
  'x-cp1251',
  'x-cp1252',
  'x-cp1253',
  'x-cp1254',
  'x-cp1255',
  'x-cp1256',
  'x-cp1257',
  'x-cp1258',
  'iso88591',
  'iso88592',
  'iso88593',
  'iso88594',
  'iso88595',
  'iso88596',
  'iso88597',
  'iso88598',
  'iso885910',
  'iso885911',
  'iso885913',
  'iso885914',
  'iso885915',
  'iso8859-1',
  'iso8859-3',
  'iso8859-4',
  'iso8859-5',
  'iso8859-6',
  'iso8859-7',
  'iso8859-8',
  'iso8859-9',
  'iso8859-10',
  'iso8859-11',
  'iso8859-13',
  'iso8859-14',
  'iso8859-15',
  'l3',
  'l4',
  'l5',
  'l6',
  'l9',
  'latin2',
  'latin3',
  'latin4',
  'latin5',
  'latin6',
  'cyrillic',
  'arabic',
  'greek',
  'hebrew',
  'tis-620',
  'utf8',
  'unicode-1-1-utf-8',
  'unicode11utf8',
  'unicode20utf8',
  'x-unicode20utf8',
];

// Invalid byte sequences for a charset, reported without a byte position.
const CHARSET_DATA = expect.objectContaining({
  name: 'DecodeSyntaxError',
  code: 'CHARSET_DATA',
});

describe('body decoder return types', () => {
  it.each([
    { decode: decodeQuotedPrintable, input: '=41' },
    { decode: decodeBase64, input: 'QQ==' },
  ])(
    'uses byte mode only for an omitted or undefined encoding ($input)',
    ({ decode, input }) => {
      const bytes: Uint8Array = decode(input, undefined);
      const text: string = decode(input, 'utf-8');
      expect(bytes).toEqual(new Uint8Array([65]));
      expect(decode(input)).toEqual(bytes);
      expect(text).toBe('A');
      // A blank charset parameter means the same as a missing one.
      expect(decode(input, '')).toBe('A');
      expect(() => decode(input, 'x-unknown')).toThrow(RangeError);
    }
  );
});

describe('charset fallback', () => {
  it('respects text options when decoding a body directly to a string', () => {
    expect(decodeBase64('YQ==', 'unknown', { fallbackEncoding: 'ascii' })).toBe(
      'a'
    );
    expect(() =>
      decodeQuotedPrintable('=FF', 'utf-8', { fatal: true })
    ).toThrow(CHARSET_DATA);
    expect(() =>
      decodeBase64('/w==', 'utf-8', { mode: 'strict', fatal: false })
    ).toThrow(CHARSET_DATA);
  });

  const options = { fallbackEncoding: 'utf-8' };

  it('uses UTF-8 by default and honors a fallback for missing labels', () => {
    const bytes = new Uint8Array([0xc3, 0xa9]);
    const latin1 = { fallbackEncoding: 'iso-8859-1' };
    expect(decodeText(bytes)).toBe('é');
    expect(decodeText(bytes, undefined, latin1)).toBe('Ã©');
    expect(decodeText(bytes, '', latin1)).toBe('Ã©');
  });

  it('preserves the original word if the fallback is also unsupported', () => {
    const word = '=?x-unknown?B?YQ==?=';
    const invalid = { fallbackEncoding: 'x-missing' };
    expect(decodeMimeWords(`${word} =?utf-8?Q?ok?=`, invalid)).toBe(
      `${word} ok`
    );
    expect(() =>
      decodeText(new Uint8Array([65]), 'x-unknown', invalid)
    ).toThrow(RangeError);
  });

  it('only uses the fallback for unsupported labels', () => {
    const bytes = new Uint8Array([0xc3, 0xa9]);
    expect(() => decodeText(bytes, 'x-unknown')).toThrow(RangeError);
    expect(decodeText(bytes, 'x-unknown', options)).toBe('é');
    expect(decodeText(bytes, 'iso-8859-1', options)).toBe('Ã©');
  });

  it('handles language tags and adjacent Q and B words independently', () => {
    const word = '=?x-unknown*en?Q?caf?=';
    expect(decodeMimeWord(word)).toBe(word);
    expect(decodeMimeWord(word, options)).toBe('caf');
    expect(decodeMimeWords(word + ' =?x-unknown?B?w6k=?=', options)).toBe(
      'café'
    );
  });

  it('preserves invalid bytes even with fallback enabled', () => {
    const word = '=?x-unknown?Q?=FF?=';
    expect(decodeMimeWord(word, options)).toBe(word);
  });

  it('allows long words only when requested', () => {
    const value = 'a'.repeat(64);
    const word = '=?utf-8?Q?' + value + '?=';
    expect(decodeMimeWords(word, options)).toBe(word);
    expect(decodeMimeWords(word, { allowOverlongWords: true })).toBe(value);
  });
});

describe('charset decoder cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not cache a transient decoder error as an unsupported label', () => {
    const error = new TypeError('Decoder unavailable');
    vi.spyOn(globalThis, 'TextDecoder').mockImplementationOnce(function () {
      throw error;
    });
    const bytes = new Uint8Array([65]);
    expect(() => decodeText(bytes, 'utf-16be')).toThrow(error);
    expect(decodeText(new Uint8Array([0, 65]), 'utf-16be')).toBe('A');
  });

  it('shares decoders between aliases without evicting them', () => {
    // More distinct labels than the old per-label cache held.
    const valid = LABELS.filter(label => {
      try {
        new TextDecoder(label);
        return true;
      } catch {
        return false;
      }
    });
    expect(valid.length).toBeGreaterThan(128);
    const bytes = new Uint8Array([65]);
    const first = valid.map(label => decodeText(bytes, label));
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    for (let round = 0; round < 3; round++)
      expect(valid.map(label => decodeText(bytes, label))).toEqual(first);
    expect(decoder).not.toHaveBeenCalled();
  });

  it('reuses decoders across Q and B words with the same charset', () => {
    const q = '=?UTF-16LE?Q?A=00?=';
    expect(decodeMimeWord(q)).toBe('A');
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    expect(decodeMimeWords(q + ' =?utf-16le?B?QgA=?=')).toBe('AB');
    expect(decoder).not.toHaveBeenCalled();
  });

  it('keeps strict and replacement modes independent after errors', () => {
    const invalid = new Uint8Array([0xc3]);
    expect(decodeText(invalid, 'utf-8')).toBe('�');
    expect(() => decodeText(invalid, 'utf-8', { fatal: true })).toThrow(
      CHARSET_DATA
    );
    expect(decodeMimeWord('=?UTF-8?Q?=C3=A9?=')).toBe('é');
    expect(decodeText(invalid, 'utf-8')).toBe('�');
  });

  it('caches an unsupported charset without storing its fallback', () => {
    const word = '=?x-unknown-cache?Q?=C3=A9?=';
    expect(decodeMimeWord(word, { fallbackEncoding: 'utf-8' })).toBe('é');
    expect(decodeMimeWord(word)).toBe(word);
    expect(decodeMimeWord(word, { fallbackEncoding: 'iso-8859-1' })).toBe('Ã©');
  });

  it('keeps supported decoders when old unknown labels are evicted', () => {
    const bytes = new Uint8Array([65]);
    const word = '=?utf-8?Q?A?=';
    expect(decodeText(bytes)).toBe('A');
    expect(decodeMimeWord(word)).toBe('A');
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    expect(decodeText(bytes, 'iso-8859-1')).toBe('A');
    for (let i = 0; i <= 256; i++) {
      decodeMimeWord(`=?unknown-${i}?Q?A?=`);
    }

    decoder.mockClear();
    expect(decodeText(bytes, 'iso-8859-1')).toBe('A');
    const recent = '=?UNKNOWN-256?Q?A?=';
    expect(decodeMimeWord(recent)).toBe(recent);
    expect(decodeText(bytes, 'UTF-8')).toBe('A');
    expect(decodeText(bytes, ' Utf-8 ')).toBe('A');
    expect(decodeMimeWord(word)).toBe('A');
    expect(decoder).not.toHaveBeenCalled();
    // At least one label must have been evicted. A cyclic workload just
    // above capacity must not cause a miss on every subsequent lookup.
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i <= 256; i++) decodeMimeWord(`=?unknown-${i}?Q?A?=`);
    }
    expect(decoder.mock.calls.length).toBeGreaterThan(0);
    expect(decoder.mock.calls.length).toBeLessThan(256);
  });

  it('does not cache oversized labels', () => {
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    const word = `=?${'x'.repeat(65)}?Q?A?=`;
    expect(decodeMimeWord(word)).toBe(word);
    expect(decodeMimeWord(word)).toBe(word);
    expect(decoder).toHaveBeenCalledTimes(2);
  });

  it('reuses one decoder across body formats and normalized labels', () => {
    expect(decodeBase64('w6k=', 'iso-8859-1')).toBe('Ã©');
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    expect(decodeQuotedPrintable('=C3=A9', ' ISO-8859-1 ')).toBe('Ã©');
    expect(decodeText(new Uint8Array([0xe9]), 'ISO-8859-1')).toBe('é');
    expect(decoder).not.toHaveBeenCalled();
  });

  it('does not construct text decoders when returning raw bytes', () => {
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    const bytes = new Uint8Array([0xff, 0x00]);
    expect(decodeBase64('/wA=')).toEqual(bytes);
    expect(decodeQuotedPrintable('=FF=00')).toEqual(bytes);
    expect(decoder).not.toHaveBeenCalled();
  });
});

describe('US-ASCII', () => {
  it.each(['us-ascii', ' ASCII ', '\tUS-ASCII\r', 'ansi_x3.4-1968'])(
    'validates %j independently of Windows-1252',
    label => {
      const bytes = new Uint8Array([0, 65, 127, 128, 195, 169, 255]);
      expect(decodeText(bytes, label)).toBe('\0A\x7f����');
      expect(() => decodeText(bytes, label, { fatal: true })).toThrow(
        CHARSET_DATA
      );
      expect(decodeText(bytes, label)).toBe('\0A\x7f����');
      expect(decodeText(bytes.subarray(0, 3), label, { fatal: true })).toBe(
        '\0A\x7f'
      );
      expect(decodeText(bytes.subarray(3, 4), 'windows-1252')).toBe('€');
    }
  );

  it('validates ASCII even as a fallback and preserves undecodable words', () => {
    const options = { fallbackEncoding: 'us-ascii' };
    for (const word of [
      '=?US-ASCII?B?gA==?=',
      '=?ascii?Q?=FF?=',
      '=?x-unknown?Q?=C3=A9?=',
    ]) {
      expect(decodeMimeWord(word, options)).toBe(word);
      expect(decodeMimeWords('=?ascii?Q?ok?= ' + word, options)).toBe(
        'ok ' + word
      );
    }
    expect(decodeBase64('/w==', 'ascii')).toBe('�');
    expect(decodeQuotedPrintable('=FF', 'us-ascii')).toBe('�');
  });
});

describe('MIME UTF-16 byte order', () => {
  it('chooses the byte order independently for each body or encoded word', () => {
    const be = '=?utf-16?Q?=FE=FF=00A?=';
    const le = '=?UTF-16?Q?=FF=FEB=00?=';
    const noBom = '=?utf-16?Q?=00C?=';
    expect(decodeMimeWords([be, le, noBom].join(' '))).toBe('ABC');
    expect(decodeQuotedPrintable('=FF=FEA=00', ' UTF-16 ')).toBe('A');
    expect(decodeBase64('AEI=', 'utf-16')).toBe('B');
    expect(
      decodeText(Uint8Array.of(0, 65), 'unknown', {
        fallbackEncoding: 'utf-16',
      })
    ).toBe('A');
    expect(decodeQuotedPrintable('A=00', 'utf-16le')).toBe('A');
    expect(decodeQuotedPrintable('=00A', 'utf-16be')).toBe('A');
  });

  it('checks invalid sequences and controls after selecting byte order', () => {
    for (const word of [
      '=?utf-16?Q?=FE=FF=00=0A?=',
      '=?utf-16?Q?=FF=FE=0D=00?=',
      '=?utf-16?Q?=00=00?=',
    ]) {
      expect(decodeMimeWord(word)).toBe(word);
      expect(() => decodeMimeWords(word, { mode: 'strict' })).toThrow(
        SyntaxError
      );
    }
    for (const input of ['=FF=FEA', '=FE=FFA', 'A']) {
      expect(decodeQuotedPrintable(input, 'utf-16')).toBe('�');
      expect(() =>
        decodeQuotedPrintable(input, 'utf-16', { mode: 'strict' })
      ).toThrow(CHARSET_DATA);
    }
  });
});

describe('SharedArrayBuffer views in decodeText', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('snapshots SharedArrayBuffer views before calling TextDecoder.decode', () => {
    const originalDecode = TextDecoder.prototype.decode;
    // Mirror WHATWG / browser TextDecoder, which throws TypeError on shared views.
    vi.spyOn(TextDecoder.prototype, 'decode').mockImplementation(function (
      this: TextDecoder,
      input?: AllowSharedBufferSource,
      options?: TextDecodeOptions
    ) {
      if (
        input &&
        ArrayBuffer.isView(input) &&
        Object.prototype.toString.call(input.buffer) ===
          '[object SharedArrayBuffer]'
      )
        throw new TypeError('The provided ArrayBufferView must not be shared');
      return originalDecode.call(this, input, options);
    });

    const sab = new SharedArrayBuffer(6);
    const full = new Uint8Array(sab);
    full.set([0, 0x41, 0x42, 0xc3, 0xa9, 0]);
    const view = full.subarray(1, 5);
    expect(decodeText(view, 'utf-8', { fatal: true })).toBe('ABé');
    expect(decodeText(full.subarray(1, 3), 'us-ascii', { fatal: false })).toBe(
      'AB'
    );
    expect(decodeText(full.subarray(1, 3), 'us-ascii', { fatal: true })).toBe(
      'AB'
    );

    const utf16 = new Uint8Array(new SharedArrayBuffer(4));
    utf16.set([0xff, 0xfe, 0x41, 0x00]);
    expect(decodeText(utf16, 'utf-16', { fatal: true })).toBe('A');

    const bad = new Uint8Array(new SharedArrayBuffer(1));
    bad[0] = 0xff;
    expect(() => decodeText(bad, 'utf-8', { fatal: true })).toThrow(
      CHARSET_DATA
    );
  });
});

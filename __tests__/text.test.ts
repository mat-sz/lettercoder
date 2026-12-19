import {
  decodeBase64,
  decodeMimeWord,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeText,
} from '../src/index.js';
import { isSupportedEncoding } from '../src/text.js';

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
      expect(() => decode(input, '')).toThrow(RangeError);
      expect(() => decode(input, 'x-unknown')).toThrow(RangeError);
    }
  );
});

describe('charset fallback', () => {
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
      TypeError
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

  it('evicts old labels while caching repeated unknown charsets', () => {
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    expect(isSupportedEncoding('unknown-0')).toBe(false);
    for (let i = 1; i <= 128; i++) {
      isSupportedEncoding('unknown-' + i);
    }

    decoder.mockClear();
    expect(isSupportedEncoding('UNKNOWN-128')).toBe(false);
    expect(decoder).not.toHaveBeenCalled();
    expect(isSupportedEncoding('unknown-0')).toBe(false);
    expect(decoder).toHaveBeenCalledOnce();
    expect(isSupportedEncoding('utf-8')).toBe(true);
  });

  it('does not cache oversized labels', () => {
    const decoder = vi.spyOn(globalThis, 'TextDecoder');
    const label = 'x'.repeat(65);
    expect(isSupportedEncoding(label)).toBe(false);
    expect(isSupportedEncoding(label)).toBe(false);
    expect(decoder).toHaveBeenCalledTimes(2);
  });
});

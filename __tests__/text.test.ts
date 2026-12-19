import { decodeMimeWord, decodeMimeWords, decodeText } from '../src/index.js';
import { isSupportedEncoding } from '../src/text.js';

describe('charset fallback', () => {
  const options = { fallbackEncoding: 'utf-8' };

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

  it('normalizes whitespace in plain headers', () => {
    expect(decodeMimeWords('  hello\r\n\tworld  ')).toBe('hello world');
  });
});

describe('charset support cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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

import { decodeBase64, decodeMimeWord } from '../src/index.js';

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
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

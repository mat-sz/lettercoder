import { decodeQuotedPrintable } from '../src/index.js';

describe('quoted-printable transport padding', () => {
  it.each([
    ['hello= \t\r\nworld', 'helloworld'],
    ['hello=\t \nworld', 'helloworld'],
    ['hello \t\r\nworld', 'hello\nworld'],
    ['hello\t \nworld \t', 'hello\nworld'],
    [' \t\r\n\t\n', '\n\n'],
    ['a \t= \t\r\n b\tc', 'a \t b\tc'],
    ['=20=09 \t\r\n=20=09\t', ' \t\n \t'],
    ['=3D \t\r\n=3D= \t\r\nx', '=\n=x'],
    ['=C3= \t\r\n=A9', 'é'],
    ['=00= \n=00\t\r\n', '\0\0\n'],
    ['end= \t', 'end='],
    ['= \t\r\n=\t\n', ''],
  ])('decodes %j in text and byte modes', (input, expected) => {
    expect(decodeQuotedPrintable(input, 'utf-8')).toBe(expected);
    expect(decodeQuotedPrintable(input)).toEqual(
      new TextEncoder().encode(expected)
    );
  });
});

describe('quoted-printable byte output', () => {
  it('decodes all byte values across padded soft breaks', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const input = Array.from(
      bytes,
      b => '=' + b.toString(16).padStart(2, '0')
    ).join('= \t\r\n');
    expect(decodeQuotedPrintable(input)).toEqual(bytes);
  });

  it('does not retain a large backing buffer for a small result', () => {
    const bytes = decodeQuotedPrintable('=\r\n'.repeat(100_000) + '=41');
    expect(bytes).toEqual(new Uint8Array([65]));
    expect(bytes.buffer.byteLength).toBe(1);
  });
});

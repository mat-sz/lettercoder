import {
  createQuotedPrintableDecoder,
  decodeQuotedPrintable,
  encodeQuotedPrintable,
} from '../src/index.js';

describe('encodeQuotedPrintable', () => {
  it.each([
    ['', ''],
    ['a_b = c\t!', 'a_b =3D c\t!'],
    ['café 👍', 'caf=C3=A9 =F0=9F=91=8D'],
    ['\r\nx\ry\nz\r\n', '\r\nx=0Dy=0Az\r\n'],
    ['x \r\ny\t\r\nz \t', 'x=20\r\ny=09\r\nz =09'],
    ['a'.repeat(76) + '\r\nb', 'a'.repeat(76) + '\r\nb'],
    ['a'.repeat(77), 'a'.repeat(75) + '=\r\naa'],
    ['a'.repeat(73) + '=', 'a'.repeat(73) + '=3D'],
    ['a'.repeat(73) + '=b', 'a'.repeat(73) + '=\r\n=3Db'],
    ['a'.repeat(74) + ' ', 'a'.repeat(74) + '=\r\n=20'],
    ['a'.repeat(74) + ' =', 'a'.repeat(74) + ' =\r\n=3D'],
  ])('encodes %j and round-trips in strict mode', (input, expected) => {
    const encoded = encodeQuotedPrintable(input);
    expect(encoded).toBe(expected);
    expect(decodeQuotedPrintable(encoded, 'utf-8', { mode: 'strict' })).toBe(
      input
    );
  });

  it('escapes binary line breaks and respects the byte view', () => {
    const view = Uint8Array.of(1, 0, 13, 10, 127, 255, 2).subarray(1, -1);
    expect(encodeQuotedPrintable(view)).toBe('=00=0D=0A=7F=FF');
  });

  it('round-trips every byte in strict mode', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const encoded = encodeQuotedPrintable(bytes);
    expect(decodeQuotedPrintable(encoded, { mode: 'strict' })).toEqual(bytes);
  });
});

describe('quoted-printable transport padding', () => {
  it.each([
    ['hello= \t\r\nworld', 'helloworld'],
    ['hello=\t \nworld', 'helloworld'],
    ['hello \t\r\nworld', 'hello\r\nworld'],
    ['hello\t \nworld \t', 'hello\nworld'],
    [' \t\r\n\t\n', '\r\n\n'],
    ['a \t= \t\r\n b\tc', 'a \t b\tc'],
    ['=20=09 \t\r\n=20=09\t', ' \t\r\n \t'],
    ['=3D \t\r\n=3D= \t\r\nx', '=\r\n=x'],
    ['=C3= \t\r\n=A9', 'é'],
    ['=00= \n=00\t\r\n', '\0\0\r\n'],
    ['end= \t', 'end'],
    ['= \t\r\n=\t\n', ''],
  ])('decodes %j in text and byte modes', (input, expected) => {
    expect(decodeQuotedPrintable(input, 'utf-8')).toBe(expected);
    expect(decodeQuotedPrintable(input)).toEqual(
      new TextEncoder().encode(expected)
    );
  });
});

describe('quoted-printable line endings', () => {
  it.each(['a\rb\r', 'a=\rb', 'a\r\nb\nc\r'])(
    'preserves literal input %j in byte and text modes',
    input => {
      expect(decodeQuotedPrintable(input)).toEqual(
        new TextEncoder().encode(input)
      );
      expect(decodeQuotedPrintable(input, 'utf-8')).toBe(input);
    }
  );

  it.each([
    ['=', ''],
    ['hello=', 'hello'],
    ['hello\r\n=', 'hello\r\n'],
    ['hello= \t', 'hello'],
    ['hello=4', 'hello=4'],
    ['hello==', 'hello='],
  ])('treats a final = in %j as a soft line break', (input, expected) => {
    expect(decodeQuotedPrintable(input, 'utf-8')).toBe(expected);
    expect(() =>
      decodeQuotedPrintable(input, 'utf-8', { mode: 'strict' })
    ).toThrow(SyntaxError);
  });

  it('only removes soft breaks, preserving encoded and hard line endings', () => {
    const input = 'a=\r\nb=\nc=0D=0A=3D\r\nd=';
    const expected = 'abc\r\n=\r\nd';
    expect(decodeQuotedPrintable(input)).toEqual(
      new TextEncoder().encode(expected)
    );
    expect(decodeQuotedPrintable(input, 'utf-8')).toBe(expected);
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
    expect(decodeQuotedPrintable(input.toUpperCase())).toEqual(bytes);
  });

  it('leaves invalid hex digits and incomplete escapes literal', () => {
    const input = '=G0=:1=0/=A\x80=\xff0=00=F';
    const expected = Uint8Array.from('=G0=:1=0/=A\x80=\xff0\0=F', char =>
      char.charCodeAt(0)
    );
    expect(decodeQuotedPrintable(input)).toEqual(expected);
  });

  it.each([
    ['plain lines', 'A'.repeat(74) + '\r\n', 'A'.repeat(74) + '\r\n'],
    ['hex escapes', '=41'.repeat(24) + '\r\n', 'A'.repeat(24) + '\r\n'],
    ['short lines', 'X\r\n', 'X\r\n'],
    ['soft breaks only', '=\r\n', ''],
    ['padded soft breaks', '= \t\r\n', ''],
  ])(
    'returns a right-sized buffer for a large body of %s',
    (_, line, decoded) => {
      const count = Math.ceil((1024 * 1024) / line.length);
      const bytes = decodeQuotedPrintable(line.repeat(count));
      expect(bytes.byteLength).toBe(decoded.length * count);
      expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
      expect(new TextDecoder().decode(bytes)).toBe(decoded.repeat(count));
    }
  );

  it('keeps the final bytes after many soft breaks in a compact buffer', () => {
    const bytes = decodeQuotedPrintable('=\r\n'.repeat(100_000) + '=41=00');
    expect(bytes).toEqual(new Uint8Array([65, 0]));
    expect(bytes.buffer.byteLength).toBe(2);
  });
});

it.each(['€', '😀', 'čĊ', '=AĀ', 'Ā=00', '\ud800'])(
  'rejects code units outside the byte range in %j',
  input => {
    expect(() => decodeQuotedPrintable(input)).toThrow(RangeError);
    expect(() => decodeQuotedPrintable(input, 'utf-8')).toThrow(RangeError);
  }
);

it('sizes large dense bodies before allocating output storage', () => {
  const size = 32768;
  const raw = '=41=\r\n'.repeat(size);
  const Original = Uint8Array;
  const allocations: number[] = [];
  class Bytes extends Original {
    static get [Symbol.species]() {
      return Original;
    }
    constructor(length: number) {
      allocations.push(length);
      super(length);
    }
  }
  vi.stubGlobal('Uint8Array', Bytes);
  try {
    const result = decodeQuotedPrintable(raw);
    expect(result.length).toBe(size);
    expect(result.every(byte => byte === 65)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(allocations).toEqual([size]);
});

it('reuses small pending tail buffers across single-byte whitespace writes', () => {
  const Original = Uint8Array;
  const allocations: number[] = [];
  class Bytes extends Original {
    static get [Symbol.species]() {
      return Original;
    }
    constructor(length: number) {
      if (length > 0) allocations.push(length);
      super(length);
    }
  }
  vi.stubGlobal('Uint8Array', Bytes);
  try {
    const decoder = createQuotedPrintableDecoder();
    for (let i = 0; i < 64; i++) expect(decoder.write(' ')).toHaveLength(0);
    expect([...decoder.write('X')]).toEqual([...Array(64).fill(32), 88]);
    expect(decoder.end()).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(allocations.length).toBeLessThanOrEqual(4);
});

describe('strict transport padding at the line limit', () => {
  const full = 'A'.repeat(76);
  const soft = 'A'.repeat(75) + '=';
  const options = { mode: 'strict' } as const;

  it.each([
    [full + ' \t\r\n', full + '\r\n'],
    [full + '\t', full],
    [soft + '  \t\r\nB', 'A'.repeat(75) + 'B'],
    ['=41'.repeat(25) + '= \r\n=42', 'A'.repeat(25) + 'B'],
    [' '.repeat(100) + '\r\n', '\r\n'],
  ])('discards trailing padding at every split in %j', (input, plain) => {
    const exact = { ...options, maxDecodedBytes: plain.length };
    expect(decodeQuotedPrintable(input, 'ascii', exact)).toBe(plain);
    for (let i = 0; i <= input.length; i++) {
      const d = createQuotedPrintableDecoder(exact);
      const bytes = Uint8Array.from([
        ...d.write(input.slice(0, i)),
        ...d.write(input.slice(i)),
        ...d.end(),
      ]);
      expect(new TextDecoder().decode(bytes)).toBe(plain);
    }
  });

  it.each([
    full + ' X',
    full + '= \r\n',
    'A'.repeat(74) + '=41',
    ' '.repeat(76) + 'A',
  ])('still charges significant content in %j', input => {
    const error = expect.objectContaining({
      code: 'QP_LINE_LENGTH',
      offset: 76,
    });
    expect(() => decodeQuotedPrintable(input, options)).toThrow(error);
    for (let i = 0; i <= input.length; i++) {
      const d = createQuotedPrintableDecoder(options);
      expect(() => {
        d.write(input.slice(0, i));
        d.write(input.slice(i));
        d.end();
      }).toThrow(error);
    }
  });
});

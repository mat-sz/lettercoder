import {
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  DecodeLimitError,
  decodeQuotedPrintable,
  decodeTransferEncoding,
  type BodyDecodeOptions,
} from '../src/index.js';

const encode = (input: string) => new TextEncoder().encode(input);

describe('tight output buffers', () => {
  // A wrapped body whose decoded size is under the limit, but whose length
  // suggests more, takes the bounded native path.
  const maximum = 4096;
  const body = new Uint8Array(maximum - 16).fill(97);
  const wrapped = btoa(String.fromCharCode(...body))
    .replace(/.{76}/g, '$&\r\n')
    .replace(/(\r\n)?$/, '\r\n'.repeat(64));

  async function decodeWith(
    load: () => Promise<typeof import('../src/index.js')>
  ) {
    const lib = await load();
    return [
      lib.decodeBase64(wrapped, { maxDecodedBytes: maximum }),
      lib.decodeQuotedPrintable('a=\r\n'.repeat(64)),
    ];
  }

  it('returns buffers sized to the decoded bytes', async () => {
    const [base64, qp] = await decodeWith(() => import('../src/index.js'));
    expect(base64).toEqual(body);
    expect(base64.buffer.byteLength).toBe(body.length);
    expect(qp.buffer.byteLength).toBe(64);
  });

  it('copies instead when ArrayBuffer transfer is unavailable', async () => {
    const prototype = ArrayBuffer.prototype as { transfer?: unknown };
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'transfer');
    delete prototype.transfer;
    vi.resetModules();
    try {
      const [base64, qp] = await decodeWith(() => import('../src/index.js'));
      expect(base64).toEqual(body);
      expect(base64.buffer.byteLength).toBe(body.length);
      expect(qp.buffer.byteLength).toBe(64);
    } finally {
      if (descriptor) Object.defineProperty(prototype, 'transfer', descriptor);
      vi.resetModules();
    }
  });
});
const zero = { maxDecodedBytes: 0 };
const one = { maxDecodedBytes: 1 };

describe('transfer-decoded byte limits', () => {
  it.each([-1, 0.1, NaN, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid maximum %j before decoding',
    maxDecodedBytes => {
      const options = { maxDecodedBytes };
      expect(() => decodeBase64('', options)).toThrow(/maxDecodedBytes/);
      expect(() => decodeQuotedPrintable('', options)).toThrow(RangeError);
      expect(() => createBase64Decoder(options)).toThrow(RangeError);
      expect(() => createQuotedPrintableDecoder(options)).toThrow(RangeError);
      expect(() => decodeTransferEncoding('', 'binary', options)).toThrow(
        RangeError
      );
    }
  );

  it.each([
    ['base64', 'Y Q =\r\n= ', 'a'],
    ['base64', '-_8=', 'ûÿ'],
    ['base64', 'SGVsbG8!', 'Hello'],
    ['quoted-printable', '=61= \t\r\n=62  ', 'ab'],
    ['quoted-printable', 'a=4Z=F', 'a=4Z=F'],
    ['quoted-printable', 'a \r\n=20=09\r', 'a\r\n \t\r'],
    ['quoted-printable', 'a \t\rb', 'a \t\rb'],
  ])(
    'charges only output for %s %j across all splits',
    (label, input, plain) => {
      const expected = Uint8Array.from(plain, ch => ch.charCodeAt(0));
      const create =
        label === 'base64' ? createBase64Decoder : createQuotedPrintableDecoder;
      const run = (options: BodyDecodeOptions, split: number) => {
        const decoder = create(options);
        return Uint8Array.from([
          ...decoder.write(input.slice(0, split)),
          ...decoder.write(encode(input.slice(split))),
          ...decoder.end(),
        ]);
      };
      const exact = { maxDecodedBytes: expected.length };
      const short = { maxDecodedBytes: expected.length - 1 };
      for (const raw of [input, encode('!' + input + '!').subarray(1, -1)]) {
        expect(decodeTransferEncoding(raw, label, exact)).toEqual(expected);
        expect(() => decodeTransferEncoding(raw, label, short)).toThrow(
          DecodeLimitError
        );
      }
      for (let split = 0; split <= input.length; split++) {
        expect(run(exact, split)).toEqual(expected);
        expect(() => run(short, split)).toThrow(DecodeLimitError);
      }
    }
  );

  it('handles zero, split padding, omitted padding and incomplete escapes', () => {
    expect(decodeBase64(' \t\n', zero)).toHaveLength(0);
    expect(decodeQuotedPrintable('=\r\n\t ', zero)).toHaveLength(0);
    expect(decodeBase64('YQ', one)).toEqual(encode('a'));
    const b = createBase64Decoder(one);
    expect(b.write('YQ')).toEqual(encode('a'));
    expect(b.write('==')).toHaveLength(0);
    expect(b.end()).toHaveLength(0);
    const q = createQuotedPrintableDecoder(one);
    expect(q.write('a=4')).toEqual(encode('a'));
    expect(() => q.end()).toThrow(
      expect.objectContaining({ name: 'DecodeLimitError', maximum: 1 })
    );
    expect(() => q.write('')).toThrow(/closed/);
  });

  it('counts residual bits and closes a stream on overflow', () => {
    const decoder = createBase64Decoder(one);
    expect(decoder.write('YW')).toEqual(encode('a'));
    expect(() => decoder.write('I=')).toThrow(DecodeLimitError);
    expect(() => decoder.end()).toThrow(/closed/);
  });

  it('enforces byte limits before charset conversion', () => {
    const strict = { mode: 'strict', maxDecodedBytes: 1 } as const;
    expect(decodeBase64('/A==', 'iso-8859-1', strict)).toBe('ü');
    expect(decodeQuotedPrintable('=FC', 'iso-8859-1', strict)).toBe('ü');
    expect(() => decodeBase64('w7w=', 'utf-8', strict)).toThrow(
      DecodeLimitError
    );
    expect(() => decodeQuotedPrintable('=C3=BC', 'utf-8', strict)).toThrow(
      DecodeLimitError
    );
  });

  it('checks pass-through transfers without copying', () => {
    for (const input of ['a', encode('a')]) {
      expect(decodeTransferEncoding(input, 'binary', one)).toBe(input);
      expect(() => decodeTransferEncoding(input, undefined, zero)).toThrow(
        DecodeLimitError
      );
    }
  });

  it('rejects unknown transfer labels when requested or in strict mode', () => {
    expect(() => decodeTransferEncoding('YQ==', 'base-64')).toThrow(
      /Unsupported transfer encoding/
    );
    expect(
      decodeTransferEncoding('YQ==', 'base-64', {
        rejectUnknownTransferEncoding: false,
      })
    ).toBe('YQ==');
    expect(() =>
      decodeTransferEncoding('YQ==', 'base-64', { mode: 'strict' })
    ).toThrow(/Unsupported transfer encoding/);
    expect(() =>
      decodeTransferEncoding('YQ==', 'base-64', {
        rejectUnknownTransferEncoding: true,
      })
    ).toThrow(/Unsupported transfer encoding/);
    expect(decodeTransferEncoding('plain', '7bit', { mode: 'strict' })).toBe(
      'plain'
    );
  });

  it('caps raw input before decoding, including cumulative streaming writes', () => {
    const options = { maxEncodedLength: 3 };
    expect(() => decodeBase64('YQ==', options)).toThrow(
      expect.objectContaining({ limit: 'maxEncodedLength', maximum: 3 })
    );
    expect(() => decodeQuotedPrintable('=\r\n=\r\n', options)).toThrow(
      DecodeLimitError
    );
    expect(() => decodeTransferEncoding('abcd', 'binary', options)).toThrow(
      DecodeLimitError
    );
    const stream = createQuotedPrintableDecoder(options);
    expect(stream.write('=\r\n')).toHaveLength(0);
    expect(() => stream.write('=')).toThrow(DecodeLimitError);
    expect(() => stream.end()).toThrow(/closed/);
    for (const invalid of [-1, 0.5, -Infinity]) {
      expect(() => createBase64Decoder({ maxEncodedLength: invalid })).toThrow(
        RangeError
      );
    }
  });

  it('avoids large allocations even for a single large write and deferred padding', () => {
    const huge = 'AAAA'.repeat(250_000);
    const padding = ' '.repeat(huge.length);
    const escaped = '=41'.repeat(250_000);
    const input = encode(escaped);
    const allocations: number[] = [];
    const native = vi.fn<() => Uint8Array>();
    const Original = Uint8Array;
    class Bytes extends Original {
      static get [Symbol.species]() {
        return Original;
      }
      constructor(size: number) {
        allocations.push(size);
        super(size);
      }
    }
    Object.defineProperty(Bytes, 'fromBase64', { value: native });
    vi.stubGlobal('Uint8Array', Bytes);
    try {
      expect(() => decodeBase64(huge, one)).toThrow(DecodeLimitError);
      expect(() => decodeQuotedPrintable(input, one)).toThrow(DecodeLimitError);
      expect(() => createBase64Decoder(one).write(huge)).toThrow(
        DecodeLimitError
      );
      expect(() => createQuotedPrintableDecoder(one).write(escaped)).toThrow(
        DecodeLimitError
      );
      const q = createQuotedPrintableDecoder(one);
      expect(q.write('=' + padding)).toHaveLength(0);
      expect(q.write('\r\n=41')).toHaveLength(1);
      expect(q.end()).toHaveLength(0);
      expect(decodeQuotedPrintable('=\n'.repeat(100_000) + '=41', one)[0]).toBe(
        65
      );
    } finally {
      vi.unstubAllGlobals();
    }
    expect(native).not.toHaveBeenCalled();
    expect(Math.max(...allocations)).toBe(1);
  });
});

it('reports the configured encoded limit across multiple writes', () => {
  for (const create of [createBase64Decoder, createQuotedPrintableDecoder]) {
    const decoder = create({ maxEncodedLength: 5 });
    decoder.write('AA');
    decoder.write('AA');
    expect(() => decoder.write('AA')).toThrow(
      expect.objectContaining({ maximum: 5, limit: 'maxEncodedLength' })
    );
    expect(() => decoder.end()).toThrow(/closed/);
  }
});

it('preserves normal subclass checks for branded errors', () => {
  class AttachmentLimit extends DecodeLimitError {}
  class HeaderLimit extends DecodeLimitError {}
  const error = new AttachmentLimit(1);
  expect(error).toBeInstanceOf(DecodeLimitError);
  expect(error).toBeInstanceOf(AttachmentLimit);
  expect(error).not.toBeInstanceOf(HeaderLimit);
  expect(new DecodeLimitError(1)).not.toBeInstanceOf(AttachmentLimit);
});

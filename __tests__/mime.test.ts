import {
  decodeMimeWord,
  decodeMimeWords,
  isMimeWord,
  UNTRUSTED_HEADER_OPTIONS,
  type MimeWordOptions,
} from '../src/index.js';

const unlimited = { maxHeaderLength: Infinity, maxMimeWords: Infinity };

function expectPreservedWord(input: string) {
  expect(decodeMimeWord(input, { unsafeControls: 'allow' })).toBe(input);
  const header = `=?utf-8?Q?one?=  ${input}\t=?utf-8?B?dHdv?= =?utf-8?Q?!?=`;
  expect(decodeMimeWords(header, { unsafeControls: 'allow' })).toBe(
    `one  ${input}\ttwo!`
  );
}

describe('MIME word validation', () => {
  it.each([
    '=??Q?abc?=',
    '=??B?YWJj?=',
    '=?*en?Q?abc?=',
    '=?utf-8*en*fr?Q?abc?=',
    '=?utf/8?Q?abc?=',
    '=?utf-8?X?abc?=',
    '=?utf-8?Q??=',
    '=?utf-8?B??=',
    '=?utf-8?Q?a?b?=',
    '=?utf-8?Q?a b?=',
    '=?utf-8?Q?a\tb?=',
    '=?utf-8?Q?a\r\nb?=',
    '=?utf-8?Q?\0?=',
    '=?utf-8?Q?\x7f?=',
    '=?utf-8?Q?😀?=',
    '=?utf-8?Q?abc=?=',
    '=?utf-8?Q?=F?=',
    '=?utf-8?Q?=0G?=',
    '=?utf-8?B?A?=',
    '=?utf-8?B?!!!!?=',
    '=?utf-8?B?====?=',
    '=?utf-8?B?A===?=',
    '=?utf-8?B?Y=Q=?=',
    '=?utf-8?B?YQ==Yg==?=',
    '=?utf-8?B?-_AA?=',
    `=?utf-8?Q?${'a'.repeat(64)}?=`,
  ])('rejects and preserves malformed input %j', input => {
    expect(isMimeWord(input)).toBe(false);
    expectPreservedWord(input);
  });

  it.each([
    [`=?utf-8?Q?${'a'.repeat(63)}?=`, 'a'.repeat(63)],
    ['=?UTF-8*en-US?q?caf=c3=a9_veille?=', 'café veille'],
    ['=?utf-8?b?YQ==?=', 'a'],
    ['=?utf-8?B?YWI=?=', 'ab'],
    ['=?utf-8?B?YWJj?=', 'abc'],
  ])('accepts and decodes %j', (input, expected) => {
    expect(isMimeWord(input)).toBe(true);
    expect(decodeMimeWord(input)).toBe(expected);
    expect(decodeMimeWords(input)).toBe(expected);
  });

  it('still validates long payloads when the length limit is relaxed', () => {
    const options = { allowOverlongWords: true, fallbackEncoding: 'utf-8' };
    const badQ = `=?utf-8?Q?${'a'.repeat(64)}=G0?=`;
    const badB = `=?utf-8?B?${'YQ=='.repeat(16)}?=`;
    expect(decodeMimeWords(`${badQ}  ${badB} =?utf-8?Q?ok?=`, options)).toBe(
      `${badQ}  ${badB} ok`
    );
  });
});

describe('MIME header whitespace', () => {
  const q = '=?utf-8?Q?A?=';
  const b = '=?utf-8?B?Qg==?=';

  it.each(['  hello\r\n\tworld  ', 'a  b\tc', ' \t ', ''])(
    'preserves plain header %j',
    input =>
      expect(decodeMimeWords(input, { unsafeControls: 'allow' })).toBe(input)
  );

  it.each([
    ['=?UTF-8?Q?=20hello_?=', ' hello '],
    ['=?UTF-8?B?IA==?=', ' '],
    ['=?UTF-8?Q?=C2=A0?=', '\u00a0'],
    [`${q} \t\r\n \t${b}`, 'AB'],
    [`${q}\u00a0${b}`, 'A\u00a0B'],
    [`${q}\r\n${b}`, 'A\r\nB'],
    [`  before\t\t${q} \r\n after  `, '  before\t\tA \r\n after  '],
    [`${q}  =?utf-8?Q?=ZZ?=\t${b}`, 'A  =?utf-8?Q?=ZZ?=\tB'],
    [`${q}\t=?unknown?Q?x?=  ${b}`, 'A\t=?unknown?Q?x?=  B'],
    ['=?utf-8?Q?A_?=  =?utf-8?Q?_B?=', 'A  B'],
  ])(
    'preserves all but inter-word linear whitespace in %j',
    (input, expected) => {
      expect(decodeMimeWords(input, { unsafeControls: 'allow' })).toBe(
        expected
      );
    }
  );
});

describe('MIME word recovery', () => {
  it('distinguishes literal underscores from escaped bytes in Q words', () => {
    const word = '=?utf-8?Q?_=5F=3D=0D=0A_?=';
    expect(isMimeWord(word)).toBe(true);
    expect(decodeMimeWord(word, { unsafeControls: 'allow' })).toBe(' _=\r\n ');
  });

  it('only joins adjacent decoded words at whitespace boundaries', () => {
    const q = '=?UTF-8?Q?one?=';
    const b = '=?utf-8?B?dHdv?=';
    expect(
      decodeMimeWords(`  prefix${q} \t${q}\r\n ${b}  ${q}. \t ${b}  `)
    ).toBe(`  prefix${q} \tonetwo  ${q}. \t two  `);
  });

  it.each([
    '=?x-unknown?Q?hello?=',
    '=?x-unknown?B?YQ==?=',
    '=?utf-8?Q?=FF?=',
    '=?utf-8?B?/w==?=',
  ])('preserves syntactically valid but undecodable words %j', input => {
    expect(isMimeWord(input)).toBe(true);
    expectPreservedWord(input);
  });

  it('preserves adjacent failures and resumes joining valid folded words', () => {
    const failures = '=??Q?ABC?=  =?utf-8?B?!!!!?=\t=?x-unknown?Q?hello?=';
    const valid = '=?utf-8?Q?caf?=\r\n\t=?utf-8?B?w6k=?=';
    expect(
      decodeMimeWords(`${failures}\r\n ${valid}  ${failures}`, {
        unsafeControls: 'allow',
      })
    ).toBe(`${failures}\r\n café  ${failures}`);
  });

  it('does not let malformed words swallow delimiter-separated words', () => {
    expect(decodeMimeWords('(=?bad),(=?utf-8?Q?ok?=)')).toBe('(=?bad),(ok)');
    expect(decodeMimeWords('=?bad,=?utf-8?Q?ok?=')).toBe('=?bad,ok');
    expect(decodeMimeWords('=?bad?=<a@b.com>,=?utf-8?Q?Alice?=<c@d.com>')).toBe(
      '=?bad?=<a@b.com>,Alice<c@d.com>'
    );
    expect(decodeMimeWords('=?utf-8?Q?A?=x,=?utf-8?Q?B?=')).toBe(
      '=?utf-8?Q?A?=x,B'
    );
    expect(decodeMimeWords('=?bad=?utf-8?Q?ok?=')).toBe('=?bad=?utf-8?Q?ok?=');
    expect(decodeMimeWords('=?utf-8?Q?a,b?=')).toBe('a,b');
    expect(() =>
      decodeMimeWords('(=?bad),(=?utf-8?Q?ok?=)', { maxMimeWords: 1 })
    ).toThrow(/maxMimeWords/);
  });

  it('keeps each encoded word independent across a long folded header', () => {
    const pair = '=?utf-8?Q?A=00?=\r\n =?utf-8?B?Qg==?=';
    expect(
      decodeMimeWords(Array(2048).fill(pair).join('\r\n '), {
        unsafeControls: 'allow',
        ...unlimited,
      })
    ).toBe('A\0B'.repeat(2048));
  });
});

it.each(['YR==', 'YWJ='])(
  'preserves words with nonzero pad bits in %j',
  value => {
    const word = '=?utf-8?B?' + value + '?=';
    expect(isMimeWord(word)).toBe(false);
    expectPreservedWord(word);
  }
);

it('scans long folds and preserves separators with invalid endings', () => {
  const word = '=?utf-8?Q?A?=';
  const folds = '\r\n \n\t'.repeat(100_000);
  expect(decodeMimeWords(word + folds + word, unlimited)).toBe('AA');
  for (const gap of [
    '\r',
    ' \r\n',
    '\n\n ',
    '\r\n \r ',
    '\n \v',
    folds + '\n',
  ]) {
    expect(
      decodeMimeWords(word + gap + word, {
        unsafeControls: 'allow',
        ...unlimited,
      })
    ).toBe('A' + gap + 'A');
  }
});

describe('header processing limits', () => {
  const valid = '=?ascii?Q?A?=';
  for (const decode of [decodeMimeWords, decodeMimeWord]) {
    it(`enforces raw length and candidate count in ${decode.name}`, () => {
      expect(
        decode(valid, { maxHeaderLength: valid.length, maxMimeWords: 1 })
      ).toBe('A');
      expect(decode('plain', { maxMimeWords: 0 })).toBe('plain');
      expect(() => decode('😀', { maxHeaderLength: 1 })).toThrow(
        expect.objectContaining({
          name: 'DecodeLimitError',
          limit: 'maxHeaderLength',
          maximum: 1,
        })
      );
      expect(() => decode(valid, { maxMimeWords: 0 })).toThrow(
        expect.objectContaining({
          name: 'DecodeLimitError',
          limit: 'maxMimeWords',
          maximum: 0,
        })
      );
      for (const value of [
        -1,
        0.5,
        NaN,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1,
      ]) {
        expect(() => decode('', { maxMimeWords: value })).toThrow(RangeError);
        expect(() => decode('', { maxHeaderLength: value })).toThrow(
          RangeError
        );
      }
    });
  }

  it('charges unknown, malformed and oversized candidates before decoding', () => {
    for (const word of ['=?unknown?Q?a?=', '=?bad', '=?' + 'X'.repeat(90)]) {
      expect(() =>
        decodeMimeWords(word + ' ' + valid, { maxMimeWords: 1 })
      ).toThrow(/maxMimeWords/);
    }
    expect(decodeMimeWords('prefix=?foo ' + valid, { maxMimeWords: 1 })).toBe(
      'prefix=?foo A'
    );
  });

  it('reports the first bidi control in the final text only when requested', () => {
    const onBidiControl = vi.fn<(codePoint: number, index: number) => void>();
    const word = '=?utf-8?Q?=E2=80=AE?=';
    expect(
      decodeMimeWords(valid + ' ' + word + ' \u2066', {
        onBidiControl,
        rejectBidiControls: false,
      })
    ).toBe('A\u202e \u2066');
    expect(onBidiControl).toHaveBeenCalledExactlyOnceWith(0x202e, 1);
    onBidiControl.mockClear();
    expect(
      decodeMimeWord('😀\u061c', { onBidiControl, rejectBidiControls: false })
    ).toBe('😀\u061c');
    expect(onBidiControl).toHaveBeenCalledExactlyOnceWith(0x61c, 2);
    expect(() =>
      decodeMimeWord(word, {
        onBidiControl: () => {
          throw new Error('bidi');
        },
      })
    ).toThrow('bidi');
  });
});

describe('safe header defaults', () => {
  it('rejects unsafe plain text while allowing explicit inspection', () => {
    const header = 'Hello\r\nBcc: victim@example.com';
    expect(() => decodeMimeWords(header)).toThrow(/Unsafe control/);
    expect(() => decodeMimeWord(header)).toThrow(/Unsafe control/);
    expect(decodeMimeWords(header, { unsafeControls: 'allow' })).toBe(header);
  });

  it('rejects bidi controls in plain and decoded text', () => {
    const word = '=?utf-8?Q?report=E2=80=AEtxt?=';
    expect(() => decodeMimeWords(word)).toThrow(/Bidi control/);
    expect(() => decodeMimeWords('plain\u202e')).toThrow(/Bidi control/);
    expect(decodeMimeWords(word, { rejectBidiControls: false })).toBe(
      'report\u202etxt'
    );
    expect(() =>
      decodeMimeWords(word, { mode: 'strict', rejectBidiControls: false })
    ).toThrow(/Bidi control/);
  });
});

describe('header control policies', () => {
  const unsafe = '=?utf-8?Q?=0A?=';
  for (const decode of [decodeMimeWord, decodeMimeWords]) {
    it(
      'applies the control policy independently of malformed word recovery in ' +
        decode.name,
      () => {
        expect(decode(unsafe, { unsafeControls: 'preserve' })).toBe(unsafe);
        expect(() => decode('\n', { unsafeControls: 'preserve' })).toThrow(
          SyntaxError
        );
        expect(() => decode(unsafe, { unsafeControls: 'reject' })).toThrow(
          SyntaxError
        );
        expect(decode('=?bad', { unsafeControls: 'reject' })).toBe('=?bad');
        expect(decode(unsafe, { unsafeControls: 'allow' })).toBe('\n');
        expect(decode('\n', { unsafeControls: 'allow' })).toBe('\n');
        expect(() =>
          decode(unsafe, { unsafeControls: 'allow', mode: 'strict' })
        ).toThrow(SyntaxError);
        expect(() => decode('\u202e', { unsafeControls: 'allow' })).toThrow(
          SyntaxError
        );
        for (const removed of [
          { allowUnsafeControls: true },
          { allowUnsafeControls: false },
          { rejectUnsafeControls: false },
          { unsafeControls: 'allow', rejectUnsafeControls: true },
        ]) {
          expect(() => decode(unsafe, removed as MimeWordOptions)).toThrow(
            /was removed\. Use unsafeControls instead/
          );
        }
      }
    );

    it('requires an ASCII reset per ISO-2022-JP word in ' + decode.name, () => {
      const strict = { mode: 'strict' } as const;
      const incomplete = '=?ISO-2022-JP?B?GyRCJCI=?=';
      const reset = '=?ISO-2022-JP?B?GyRCJCIbKEI=?=';
      expect(decode(incomplete)).toBe('あ');
      expect(() => decode(incomplete, strict)).toThrow(/ASCII mode/);
      expect(decode(reset, strict)).toBe('あ');
      expect(decode('=?iso-2022-jp?Q?=1B$B$"=1B(Babc?=', strict)).toBe('あabc');
      expect(() =>
        decode('=?unknown?Q?=1B(Jabc?=', {
          ...strict,
          fallbackEncoding: 'iso-2022-jp',
        })
      ).toThrow(/ASCII mode/);
    });
  }
});

describe('header limits and presets', () => {
  const word = '=?utf-8?Q?A?=';
  for (const decode of [decodeMimeWord, decodeMimeWords]) {
    it('counts candidates anywhere in ' + decode.name, () => {
      for (const input of [
        word + ' ' + word,
        'plain =?bad\t' + word,
        '=?unknown?Q?x?= ' + word,
      ]) {
        expect(() => decode(input, { maxMimeWords: 1 })).toThrow(
          expect.objectContaining({ limit: 'maxMimeWords' })
        );
      }
      expect(() => decode('prefix ' + word, { maxMimeWords: 0 })).toThrow(
        /maxMimeWords/
      );
      expect(decode('prefix' + word, { maxMimeWords: 0 })).toBe(
        'prefix' + word
      );
    });
    it(
      'composes the untrusted preset with current options in ' + decode.name,
      () => {
        const unsafe = '=?utf-8?Q?=0A?=';
        for (const unsafeControls of ['allow', 'reject', 'preserve'] as const) {
          const options = {
            ...UNTRUSTED_HEADER_OPTIONS,
            unsafeControls,
            maxMimeWords: 1,
            maxHeaderLength: 100,
            rejectBidiControls: false,
            fallbackEncoding: 'ascii',
            allowOverlongWords: true,
            onBidiControl: vi.fn<(codePoint: number, index: number) => void>(),
          };
          expect(decode(word, options)).toBe('A');
          expect(() => decode(unsafe, options)).toThrow(SyntaxError);
          expect(() => decode('\u202e', options)).toThrow(SyntaxError);
          expect(options.onBidiControl).toHaveBeenCalledOnce();
        }
        expect(
          decode(unsafe, {
            ...UNTRUSTED_HEADER_OPTIONS,
            mode: 'permissive',
            unsafeControls: 'preserve',
          })
        ).toBe(unsafe);
      }
    );
  }
  it('retains the single-word contract within budget', () => {
    const pair = word + ' ' + word;
    expect(decodeMimeWord(pair, { maxMimeWords: 2 })).toBe(pair);
    expect(decodeMimeWords(pair, { maxMimeWords: 2 })).toBe('AA');
  });
});

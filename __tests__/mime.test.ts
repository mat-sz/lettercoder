import { decodeMimeWord, decodeMimeWords, isMimeWord } from '../src/index.js';

function expectPreservedWord(input: string) {
  expect(decodeMimeWord(input)).toBe(input);
  const header = `=?utf-8?Q?one?=  ${input}\t=?utf-8?B?dHdv?= =?utf-8?Q?!?=`;
  expect(decodeMimeWords(header)).toBe(`one  ${input}\ttwo!`);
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
    input => expect(decodeMimeWords(input)).toBe(input)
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
      expect(decodeMimeWords(input)).toBe(expected);
    }
  );
});

describe('MIME word recovery', () => {
  it('distinguishes literal underscores from escaped bytes in Q words', () => {
    const word = '=?utf-8?Q?_=5F=3D=0D=0A_?=';
    expect(isMimeWord(word)).toBe(true);
    expect(decodeMimeWord(word, { allowUnsafeControls: true })).toBe(
      ' _=\r\n '
    );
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
    expect(decodeMimeWords(`${failures}\r\n ${valid}  ${failures}`)).toBe(
      `${failures}\r\n café  ${failures}`
    );
  });

  it('keeps each encoded word independent across a long folded header', () => {
    const pair = '=?utf-8?Q?A=00?=\r\n =?utf-8?B?Qg==?=';
    expect(
      decodeMimeWords(Array(2048).fill(pair).join('\r\n '), {
        allowUnsafeControls: true,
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
  expect(decodeMimeWords(word + folds + word)).toBe('AA');
  for (const gap of [
    '\r',
    ' \r\n',
    '\n\n ',
    '\r\n \r ',
    '\n \v',
    folds + '\n',
  ]) {
    expect(decodeMimeWords(word + gap + word)).toBe('A' + gap + 'A');
  }
});

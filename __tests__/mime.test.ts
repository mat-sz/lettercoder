import { decodeMimeWord, decodeMimeWords, isMimeWord } from '../src/index.js';

describe('MIME word validation', () => {
  it.each([
    '=??Q?abc?=',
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
    '=?utf-8?Q?😀?=',
    '=?utf-8?Q?abc=?=',
    '=?utf-8?Q?=F?=',
    '=?utf-8?Q?=0G?=',
    '=?utf-8?B?A?=',
    '=?utf-8?B?!!!!?=',
    '=?utf-8?B?====?=',
    '=?utf-8?B?A===?=',
    '=?utf-8?B?YQ==Yg==?=',
    '=?utf-8?B?-_AA?=',
    `=?utf-8?Q?${'a'.repeat(64)}?=`,
  ])('rejects and preserves malformed input %j', input => {
    expect(isMimeWord(input)).toBe(false);
    expect(decodeMimeWord(input)).toBe(input);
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
  });
});

describe('MIME word recovery', () => {
  it('distinguishes literal underscores from escaped bytes in Q words', () => {
    const word = '=?utf-8?Q?_=5F=3D=0D=0A_?=';
    expect(isMimeWord(word)).toBe(true);
    expect(decodeMimeWord(word)).toBe(' _=\r\n ');
  });

  it('only joins adjacent decoded words at whitespace boundaries', () => {
    const q = '=?UTF-8?Q?one?=';
    const b = '=?utf-8?B?dHdv?=';
    expect(
      decodeMimeWords(`  prefix${q} \t${q}\r\n ${b}  ${q}. \t ${b}  `)
    ).toBe(`prefix${q} onetwo ${q}. two`);
  });

  it.each([
    '=?x-unknown?Q?hello?=',
    '=?x-unknown?B?YQ==?=',
    '=?utf-8?Q?=FF?=',
    '=?utf-8?B?/w==?=',
  ])('preserves syntactically valid but undecodable words %j', input => {
    expect(isMimeWord(input)).toBe(true);
    expect(decodeMimeWord(input)).toBe(input);
  });

  it.each([
    '=?utf-8?B?A?=',
    '=?utf-8?Q?=ZZ?=',
    '=?x-unknown?B?YQ==?=',
    '=?x-unknown?Q?hello?=',
  ])('continues decoding on both sides of %j', input => {
    expect(
      decodeMimeWords(`=?utf-8?Q?one?= ${input} =?utf-8?B?dHdv?= =?utf-8?Q?!?=`)
    ).toBe(`one ${input} two!`);
  });
});

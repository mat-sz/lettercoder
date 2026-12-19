import { decodeMimeWords } from '../src/index.js';

const strict = { mode: 'strict' } as const;

describe('characters split across adjacent MIME words', () => {
  it.each([
    ['two Q words', '=?utf-8?q?J=C3?= =?utf-8?q?=B6rg?=', 'Jörg'],
    [
      'three words',
      '=?utf-8?q?=F0=9F?= =?utf-8?q?=91?= =?utf-8?q?=8D!?=',
      '👍!',
    ],
    ['Q then B', '=?utf-8?q?J=C3?= =?UTF-8?B?tnJn?=', 'Jörg'],
    ['a folded run', '=?utf-8?q?J=C3?=\r\n =?utf-8?q?=B6rg?=', 'Jörg'],
    [
      'labels with the same encoding',
      '=?latin1?q?caf?= =?iso-8859-1?q?=E9?=',
      'café',
    ],
    [
      'an ISO-2022-JP escape in the first word',
      '=?iso-2022-jp?B?GyRC?= =?iso-2022-jp?B?JEIbKEI=?=',
      'ぢ',
    ],
  ])('joins %s in permissive mode', (_name, input, expected) => {
    expect(decodeMimeWords(input)).toBe(expected);
  });

  it('keeps RFC 2047 per-word decoding in strict mode', () => {
    expect(() =>
      decodeMimeWords('=?utf-8?q?J=C3?= =?utf-8?q?=B6rg?=', strict)
    ).toThrow(expect.objectContaining({ code: 'CHARSET_DATA', offset: 0 }));
  });

  it.each([
    [
      'different encodings',
      '=?utf-8?q?J=C3?= =?iso-8859-1?q?=B6rg?=',
      '=?utf-8?q?J=C3?= ¶rg',
    ],
    [
      'words separated by text',
      '=?utf-8?q?J=C3?= x =?utf-8?q?=B6rg?=',
      '=?utf-8?q?J=C3?= x =?utf-8?q?=B6rg?=',
    ],
    [
      'generic UTF-16 payloads',
      '=?utf-16?B?/v8AQQ==?= =?utf-16?B?/v8AQg==?=',
      'AB',
    ],
  ])('does not join %s', (_name, input, expected) => {
    expect(decodeMimeWords(input)).toBe(expected);
  });

  it.each([
    [
      'an invalid word',
      '=?utf-8?q?a?= =?utf-8?q?=FF?= =?utf-8?q?b?=',
      'a =?utf-8?q?=FF?= b',
    ],
    [
      'an unsafe control',
      '=?utf-8?q?a=0A?= =?utf-8?q?b?=',
      '=?utf-8?q?a=0A?= b',
    ],
  ])(
    'falls back to separate words when the run contains %s',
    (_name, input, expected) => {
      expect(decodeMimeWords(input)).toBe(expected);
    }
  );
});

describe('MIME words next to header delimiters', () => {
  it.each([
    [
      'a comment',
      '(=?utf-8?q?J=C3=B6rg?=) <j@example.com>',
      '(Jörg) <j@example.com>',
    ],
    ['a comment with two words', '(=?utf-8?q?a?= =?utf-8?q?b?=)', '(ab)'],
    ['a comma', '=?utf-8?q?J=C3=B6rg?=, x', 'Jörg, x'],
    ['a leading comma', 'a@example.com,=?utf-8?q?b?=', 'a@example.com,b'],
    ['a semicolon', '=?utf-8?q?a?=; b', 'a; b'],
    [
      'an angle address',
      '=?utf-8?q?J=C3=B6rg?=<j@example.com>',
      'Jörg<j@example.com>',
    ],
    ['a parenthesis in Q text', '=?utf-8?q?a)b?=', 'a)b'],
  ])('decodes a word next to %s in both modes', (_name, input, expected) => {
    expect(decodeMimeWords(input)).toBe(expected);
    expect(decodeMimeWords(input, strict)).toBe(expected);
  });

  it('decodes words inside quoted strings only in permissive mode', () => {
    const input = '"=?utf-8?q?J=C3=B6rg?=" <j@example.com>';
    expect(decodeMimeWords(input)).toBe('"Jörg" <j@example.com>');
    expect(decodeMimeWords(input, strict)).toBe(input);
  });

  it.each([
    ['text before the word', 'x=?utf-8?q?a?='],
    ['text after the word', '=?utf-8?q?a?=x'],
    ['a word after a closing delimiter', '=?utf-8?q?a?=)=?utf-8?q?b?='],
  ])('still requires a boundary: %s', (_name, input) => {
    const expected = input.replace('=?utf-8?q?a?=)', 'a)');
    expect(decodeMimeWords(input)).toBe(expected);
  });

  it('keeps malformed words encoded and reports them in strict mode', () => {
    expect(decodeMimeWords('(=?bad?=)')).toBe('(=?bad?=)');
    expect(() => decodeMimeWords('(=?bad?=)', strict)).toThrow(
      expect.objectContaining({ code: 'MIME_WORD', offset: 1 })
    );
    // A malformed word still consumes its atom, hiding no nested word.
    expect(decodeMimeWords('(=?a?b?c?=?utf-8?q?x?=)')).toBe(
      '(=?a?b?c?=?utf-8?q?x?=)'
    );
  });
});

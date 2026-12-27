import { checkHeader } from './input.js';
import {
  booleanOption,
  stringOption,
  DecodeLimitError,
  DecodeSyntaxError,
  decodeMode,
  own,
  readLimit,
  type DecodeOptions,
} from './policy.js';
import { decodeBase64Bytes, isBase64Word } from './base64.js';
import { decodeQBytes } from './qp.js';
import {
  charsetAllowlist,
  getTextDecoder,
  runDecoder,
  type Decoder,
} from './text.js';
import { invisibleIndex } from './invisible.js';

export interface MimeWordOptions extends DecodeOptions {
  /** Preserve unsafe words (default), reject all controls, or allow inspection. */
  unsafeControls?: 'preserve' | 'reject' | 'allow';
  /** Reject Unicode bidi controls in the complete result. Defaults to true. */
  rejectBidiControls?: boolean;
  /**
   * Reject invisible (default-ignorable) characters in the complete result,
   * such as zero-width spaces, soft hyphens, fillers and tag characters.
   * Joiners and variation selectors are allowed in emoji sequences and in
   * scripts that use them, and tag characters inside subdivision flags. Bidi
   * controls have their own option. Defaults to false.
   */
  rejectInvisibleCharacters?: boolean;
  /** Try this charset for unsupported or disallowed labels. By default the word is preserved. */
  fallbackEncoding?: string;
  /** Only decode words in these charsets. See TextDecodeOptions.allowedCharsets. */
  allowedCharsets?: readonly string[];
  /** Accept encoded words beyond the RFC 2047 limit of 75 characters. */
  allowOverlongWords?: boolean;
  /**
   * Maximum raw header length in UTF-16 code units. Defaults to 8192.
   * Pass Infinity to remove the limit.
   */
  maxHeaderLength?: number;
  /**
   * Count all candidate words, including malformed and unknown ones.
   * Defaults to 128. Pass Infinity to remove the limit.
   */
  maxMimeWords?: number;
  /** Called once for the first Unicode bidi control in the resulting text. */
  onBidiControl?: (codePoint: number, index: number) => void;
  /** Called once for the first invisible character in the resulting text. */
  onInvisibleCharacter?: (codePoint: number, index: number) => void;
}

export const DEFAULT_MAX_HEADER_LENGTH = 8192;
export const DEFAULT_MAX_MIME_WORDS = 128;

/** Conservative limits and validation for untrusted headers. */
export const UNTRUSTED_HEADER_OPTIONS = Object.freeze({
  mode: 'strict' as const,
  maxHeaderLength: DEFAULT_MAX_HEADER_LENGTH,
  maxMimeWords: DEFAULT_MAX_MIME_WORDS,
  unsafeControls: 'reject' as const,
  rejectBidiControls: true,
});

const MIME_WORD = /^=\?([^?]+)\?([bq])\?([^?]+)\?=$/i;
const CHARSET =
  /^([a-z0-9!#$%&'+^_`{|}~-]+)(?:\*[a-z]{1,8}(?:-[a-z0-9]{1,8})*)?$/i;

// Keep MIME payload restrictions here. Body decoders accept more permissive input.
const B_ENCODING = {
  accepts: isBase64Word,
  decodeBytes: decodeBase64Bytes,
};
const Q_ENCODING = {
  accepts: (value: string) =>
    /^[!-~]+$/.test(value) && !/=(?![0-9a-f]{2})/i.test(value),
  decodeBytes: decodeQBytes,
};

interface ParsedMimeWord {
  charset: string;
  value: string;
  decodeBytes: (value: string) => Uint8Array;
}

// Prefixing before slicing makes V8 flatten a new string instead of
// retaining the whole source email in the result or in RegExp match state.
// yarn bench reports the heap retained by decoded subjects.
function copyText(value: string): string {
  return (' ' + value).slice(1);
}

function parseMimeWord(
  input: string,
  allowOverlong = false
): ParsedMimeWord | undefined {
  if (input.length > 75 && !allowOverlong) {
    return;
  }

  if (!input.startsWith('=?')) return;
  const match = MIME_WORD.exec(copyText(input));
  if (!match) {
    return;
  }

  const [, label, type, value] = match;
  const charset = CHARSET.exec(label)?.[1];
  if (!charset) {
    return;
  }

  const encoding = type === 'B' || type === 'b' ? B_ENCODING : Q_ENCODING;
  if (!encoding.accepts(value)) {
    return;
  }

  return { charset, value, decodeBytes: encoding.decodeBytes };
}

/** Check MIME syntax without requiring runtime support for the charset. */
export function isMimeWord(input: string): boolean {
  checkHeader(input);
  return parseMimeWord(input) !== undefined;
}

// Check decoded characters, not transfer bytes. A charset may encode a
// newline with several bytes, or use zero bytes for ordinary characters.
function unsafeIndex(text: string) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code < 32 && code !== 9) ||
      (code >= 127 && code <= 159) ||
      code === 0x2028 ||
      code === 0x2029
    )
      return i;
  }
  return -1;
}

const REMOVED_OPTIONS = ['allowUnsafeControls', 'rejectUnsafeControls'];

function controlPolicy(strict: boolean, options?: MimeWordOptions) {
  // Fail loudly rather than silently ignore a removed safety option.
  for (const name of REMOVED_OPTIONS)
    if (own(options as Record<string, unknown> | undefined, name) !== undefined)
      throw new TypeError(`${name} was removed. Use unsafeControls instead.`);
  const controls = own(options, 'unsafeControls');
  if (
    controls !== undefined &&
    controls !== 'preserve' &&
    controls !== 'reject' &&
    controls !== 'allow'
  )
    throw new TypeError(
      'Expected unsafeControls to be preserve, reject or allow'
    );
  return strict ? 'reject' : (controls ?? 'preserve');
}

function callbackOption<K extends 'onBidiControl' | 'onInvisibleCharacter'>(
  options: MimeWordOptions | undefined,
  name: K
): MimeWordOptions[K] {
  const callback = own(options, name);
  if (callback !== undefined && typeof callback !== 'function')
    throw new TypeError(`Expected ${name} to be a function`);
  return callback;
}

function headerPolicy(input: string, options?: MimeWordOptions) {
  checkHeader(input);
  const strict = decodeMode(options) === 'strict';
  const maximum = readLimit(
    'maxHeaderLength',
    own(options, 'maxHeaderLength'),
    DEFAULT_MAX_HEADER_LENGTH
  );
  if (input.length > maximum)
    throw new DecodeLimitError(maximum, 'maxHeaderLength');

  const bidi = booleanOption(
    'rejectBidiControls',
    own(options, 'rejectBidiControls')
  );

  return {
    strict,
    maximum: readLimit(
      'maxMimeWords',
      own(options, 'maxMimeWords'),
      DEFAULT_MAX_MIME_WORDS
    ),
    allowOverlong: booleanOption(
      'allowOverlongWords',
      own(options, 'allowOverlongWords')
    ),
    fallback: stringOption(
      'fallbackEncoding',
      own(options, 'fallbackEncoding')
    ),
    allowed: charsetAllowlist(own(options, 'allowedCharsets')),
    controls: controlPolicy(strict, options),
    rejectBidi: strict || bidi !== false,
    onBidiControl: callbackOption(options, 'onBidiControl'),
    rejectInvisible:
      booleanOption(
        'rejectInvisibleCharacters',
        own(options, 'rejectInvisibleCharacters')
      ) === true,
    onInvisibleCharacter: callbackOption(options, 'onInvisibleCharacter'),
  };
}

type HeaderPolicy = ReturnType<typeof headerPolicy>;

// RFC 2047 section 3 requires a return to ASCII within each encoded word.
// TextDecoder checks the byte sequences but accepts a missing final reset.
function checkAsciiReset(bytes: Uint8Array, offset: number) {
  const last = bytes.lastIndexOf(0x1b);
  if (last !== -1 && (bytes[last + 1] !== 0x28 || bytes[last + 2] !== 0x42))
    throw new DecodeSyntaxError('MIME_ASCII_RESET', offset);
}

interface WordBytes {
  decoder: Decoder;
  bytes: Uint8Array;
}

// Parse a word and transfer-decode its payload. Strict mode throws where
// permissive mode returns undefined to keep the word encoded.
function wordBytes(
  input: string,
  policy: HeaderPolicy,
  offset: number
): WordBytes | undefined {
  const word = parseMimeWord(input, policy.allowOverlong);
  if (!word) {
    if (policy.strict && input.startsWith('=?'))
      throw new DecodeSyntaxError('MIME_WORD', offset);
    return;
  }

  try {
    const decoder = getTextDecoder(
      word.charset,
      policy.fallback,
      true,
      policy.allowed
    );
    if (!decoder) {
      if (policy.strict)
        throw new RangeError(
          policy.fallback === undefined &&
            policy.allowed &&
            getTextDecoder(word.charset, undefined, true)
            ? 'Disallowed MIME charset'
            : 'Unsupported MIME charset'
        );
      return;
    }
    const bytes = word.decodeBytes(word.value);
    if (policy.strict && decoder.encoding === 'iso-2022-jp')
      checkAsciiReset(bytes, offset);
    return { decoder, bytes };
  } catch (error) {
    if (policy.strict) throw error;
    return;
  }
}

// Convert transfer-decoded bytes to text and apply the control policy.
function wordText(
  { decoder, bytes }: WordBytes,
  policy: HeaderPolicy,
  offset: number
): string | undefined {
  let text: string;
  try {
    text = runDecoder(decoder, bytes, true, offset);
  } catch (error) {
    if (policy.strict) throw error;
    return;
  }
  if (policy.controls !== 'allow' && unsafeIndex(text) >= 0) {
    if (policy.controls === 'reject')
      throw new DecodeSyntaxError('HEADER_CONTROL', offset);
    return;
  }
  return text;
}

function tryDecodeMimeWord(
  input: string,
  policy: HeaderPolicy,
  offset = 0
): string | undefined {
  const word = wordBytes(input, policy, offset);
  return word && wordText(word, policy, offset);
}

function finishHeader(text: string, policy: HeaderPolicy) {
  if (policy.controls !== 'allow') {
    const index = unsafeIndex(text);
    if (index >= 0)
      throw new DecodeSyntaxError('HEADER_CONTROL', index, 'output');
  }
  if (policy.onBidiControl || policy.rejectBidi) {
    const index = text.search(/\p{Bidi_Control}/u);
    if (index >= 0) {
      policy.onBidiControl?.(text.codePointAt(index)!, index);
      if (policy.rejectBidi)
        throw new DecodeSyntaxError('HEADER_BIDI', index, 'output');
    }
  }
  if (policy.onInvisibleCharacter || policy.rejectInvisible) {
    const index = invisibleIndex(text);
    if (index >= 0) {
      policy.onInvisibleCharacter?.(text.codePointAt(index)!, index);
      if (policy.rejectInvisible)
        throw new DecodeSyntaxError('HEADER_INVISIBLE', index, 'output');
    }
  }
  return text;
}

export function decodeMimeWord(
  input: string,
  options?: MimeWordOptions
): string {
  const policy = headerPolicy(input, options);
  // A malformed single-word input can still contain several candidates.
  // Count them without changing this API's all-or-nothing decoding.
  if (policy.maximum !== Infinity) scanWords(input, policy);
  const decoded = tryDecodeMimeWord(input, policy);
  return finishHeader(decoded ?? copyText(input), policy);
}

// In permissive mode accept LF-only folds from normalized messages.
function isLinearWhitespace(
  input: string,
  start: number,
  end: number,
  strict: boolean
) {
  for (let i = start; i < end; i++) {
    if (input[i] === ' ' || input[i] === '\t') continue;
    if (input[i] === '\r') i++;
    else if (strict) return false;
    if (input[i] !== '\n' || ++i >= end) return false;
    if (input[i] !== ' ' && input[i] !== '\t') return false;
  }
  return end > start;
}

function isSeparator(
  input: string,
  offset: number,
  strict: boolean,
  throwOnUnicode = strict
) {
  const char = input[offset];
  if (char === ' ' || char === '\t' || char === '\r' || char === '\n')
    return true;
  if (char > ' ' && char <= '~') return false;
  if (!/\s/.test(char)) return false;
  if (throwOnUnicode) throw new DecodeSyntaxError('MIME_SEPARATOR', offset);
  return !strict;
}

// RFC 2047 section 5 allows encoded words inside comments and in phrases,
// where address punctuation can follow without whitespace. Encoded words
// inside quoted strings violate the RFC but are common, so permissive mode
// accepts quotes as delimiters too.
function opensWord(char: string, strict: boolean) {
  return (
    char === '(' || char === ',' || char === ';' || (!strict && char === '"')
  );
}

function closesWord(char: string, strict: boolean) {
  return (
    char === ')' ||
    char === ',' ||
    char === ';' ||
    char === '<' ||
    (!strict && char === '"')
  );
}

// The end of a word shaped like "=?charset?X?text?=" starting at start, or
// -1. Its parts cannot contain "?" or whitespace, so the third "?" must be
// followed by "=".
function encodedWordEnd(
  input: string,
  start: number,
  strict: boolean,
  throwOnUnicode: boolean
) {
  let marks = 0;
  for (let i = start + 2; i < input.length; i++) {
    if (input[i] === '?') {
      if (++marks === 3) return input[i + 1] === '=' ? i + 2 : -1;
    } else if (isSeparator(input, i, strict, throwOnUnicode)) return -1;
  }
  return -1;
}

// Look for candidate starts without running a global regex over the message.
// A well-formed word may end at a closing delimiter. Otherwise consume the
// entire atom so a malformed word cannot hide a nested match.
function scanWords(
  input: string,
  { strict, maximum }: HeaderPolicy,
  visit?: (start: number, end: number) => void
) {
  const throwOnUnicode = Boolean(visit) && strict;
  let count = 0;
  let start = 0;
  while ((start = input.indexOf('=?', start)) !== -1) {
    if (
      start &&
      !isSeparator(input, start - 1, strict, throwOnUnicode) &&
      !opensWord(input[start - 1], strict)
    ) {
      start += 2;
      continue;
    }
    if (++count > maximum) throw new DecodeLimitError(maximum, 'maxMimeWords');
    let end = encodedWordEnd(input, start, strict, throwOnUnicode);
    if (
      end === -1 ||
      (end < input.length &&
        !isSeparator(input, end, strict, throwOnUnicode) &&
        !closesWord(input[end], strict))
    ) {
      end = start + 2;
      while (
        end < input.length &&
        !isSeparator(input, end, strict, throwOnUnicode) &&
        !closesWord(input[end], strict) &&
        !opensWord(input[end], strict)
      )
        end++;
    }
    visit?.(start, end);
    start = end;
  }
}

export function decodeMimeWords(
  input: string,
  options?: MimeWordOptions
): string {
  const policy = headerPolicy(input, options);

  let output = '';
  let lastDecodedEnd = 0;
  function emit(start: number, end: number, decoded: string) {
    // Omit only the separator between two successfully decoded words.
    if (
      !lastDecodedEnd ||
      !isLinearWhitespace(input, lastDecodedEnd, start, policy.strict)
    ) {
      output += copyText(input.slice(lastDecodedEnd, start));
    }
    output += decoded;
    lastDecodedEnd = end;
  }

  // Some mailers split a multibyte character across adjacent words, which
  // RFC 2047 forbids. Permissive mode converts a run of adjacent words in
  // the same encoding as one byte sequence, as most mail clients do. If the
  // run as a whole fails, each word is converted on its own.
  type RunWord = WordBytes & { start: number; end: number };
  let run: RunWord[] = [];
  function flush() {
    const words = run;
    run = [];
    let mergedControl = false;
    if (words.length > 1) {
      const bytes = new Uint8Array(
        words.reduce((length, word) => length + word.bytes.length, 0)
      );
      let length = 0;
      for (const word of words) {
        bytes.set(word.bytes, length);
        length += word.bytes.length;
      }
      const first = words[0];
      let merged: string | undefined;
      try {
        merged = runDecoder(first.decoder, bytes, true, first.start);
      } catch {
        // Fall back to decoding each word separately.
      }
      if (merged !== undefined) {
        if (policy.controls === 'allow' || unsafeIndex(merged) < 0) {
          emit(first.start, words[words.length - 1].end, merged);
          return;
        }
        mergedControl = true;
      }
    }
    for (const word of words) {
      const decoded = wordText(word, policy, word.start);
      if (decoded !== undefined) emit(word.start, word.end, decoded);
    }
    if (mergedControl && policy.controls === 'reject')
      throw new DecodeSyntaxError('HEADER_CONTROL', words[0].start);
  }

  scanWords(input, policy, (start, end) => {
    const word = wordBytes(input.slice(start, end), policy, start);
    if (!word) return flush();
    const previous = run[run.length - 1];
    if (
      !previous ||
      policy.strict ||
      // Generic UTF-16 reads a byte order mark from each payload.
      word.decoder.encoding === 'utf-16' ||
      word.decoder.encoding !== previous.decoder.encoding ||
      !isLinearWhitespace(input, previous.end, start, false)
    )
      flush();
    run.push({ ...word, start, end });
  });
  flush();

  output += copyText(input.slice(lastDecodedEnd));
  return finishHeader(output, policy);
}

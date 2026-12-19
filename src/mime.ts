import {
  DecodeLimitError,
  decodeMode,
  readLimit,
  type DecodeOptions,
} from './policy.js';
import { decodeBase64Bytes, isBase64Word } from './base64.js';
import { decodeQBytes } from './qp.js';
import { getTextDecoder } from './text.js';

export interface MimeWordOptions extends DecodeOptions {
  /** Allow unsafe plain text and decoded controls for inspection only. */
  allowUnsafeControls?: boolean;
  /** Reject unsafe controls in the complete result. Defaults to true. */
  rejectUnsafeControls?: boolean;
  /** Reject Unicode bidi controls in the complete result. Defaults to true. */
  rejectBidiControls?: boolean;
  /** Try this charset for unsupported labels. By default the word is preserved. */
  fallbackEncoding?: string;
  /** Accept encoded words beyond the RFC 2047 limit of 75 characters. */
  allowOverlongWords?: boolean;
  /** Maximum raw header length in UTF-16 code units. */
  maxHeaderLength?: number;
  /** Count all candidate words, including malformed and unknown ones. */
  maxMimeWords?: number;
  /** Called once for the first Unicode bidi control in the resulting text. */
  onBidiControl?: (codePoint: number, index: number) => void;
}

/** Conservative limits and validation for untrusted headers. */
export const UNTRUSTED_HEADER_OPTIONS = Object.freeze({
  mode: 'strict' as const,
  maxHeaderLength: 8192,
  maxMimeWords: 128,
  rejectUnsafeControls: true,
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
function copyText(value: string): string {
  return (' ' + value).slice(1);
}

function parseMimeWord(
  input: string,
  options?: MimeWordOptions
): ParsedMimeWord | undefined {
  if (input.length > 75 && !options?.allowOverlongWords) {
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
  return parseMimeWord(input) !== undefined;
}

// Check decoded characters, not transfer bytes. A charset may encode a
// newline with several bytes, or use zero bytes for ordinary characters.
function hasUnsafeControls(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code < 32 && code !== 9) ||
      (code >= 127 && code <= 159) ||
      code === 0x2028 ||
      code === 0x2029
    )
      return true;
  }
  return false;
}

function checkHeaderText(text: string): string {
  if (hasUnsafeControls(text))
    throw new SyntaxError('Unsafe control character in header');
  return text;
}

function tryDecodeMimeWord(
  input: string,
  strict: boolean,
  options?: MimeWordOptions
): string | undefined {
  const word = parseMimeWord(input, options);
  if (!word) {
    if (strict && input.startsWith('=?'))
      throw new SyntaxError('Invalid MIME word');
    return;
  }

  try {
    const decoder = getTextDecoder(
      word.charset,
      options?.fallbackEncoding,
      true
    );
    if (!decoder) {
      if (strict) throw new RangeError('Unsupported MIME charset');
      return;
    }
    const text = decoder.decode(word.decodeBytes(word.value));
    if (strict) return checkHeaderText(text);
    if (options?.allowUnsafeControls !== true && hasUnsafeControls(text))
      return;
    return text;
  } catch (error) {
    if (strict) throw error;
    return undefined;
  }
}

function wordBudget(input: string, options?: MimeWordOptions) {
  const maximum = readLimit('maxHeaderLength', options?.maxHeaderLength);
  if (input.length > maximum)
    throw new DecodeLimitError(maximum, 'maxHeaderLength');
  return readLimit('maxMimeWords', options?.maxMimeWords);
}

function finishHeader(
  text: string,
  strict: boolean,
  options?: MimeWordOptions
) {
  if (
    strict ||
    options?.rejectUnsafeControls === true ||
    (options?.rejectUnsafeControls === undefined &&
      options?.allowUnsafeControls !== true)
  )
    checkHeaderText(text);
  if (
    options?.onBidiControl ||
    options?.rejectBidiControls !== false ||
    strict
  ) {
    const index = text.search(/\p{Bidi_Control}/u);
    if (index >= 0) {
      options?.onBidiControl?.(text.charCodeAt(index), index);
      if (strict || options?.rejectBidiControls !== false)
        throw new SyntaxError('Bidi control character in header');
    }
  }
  return text;
}

export function decodeMimeWord(
  input: string,
  options?: MimeWordOptions
): string {
  const strict = decodeMode(options) === 'strict';
  const maximum = wordBudget(input, options);
  if (maximum === 0 && input.startsWith('=?'))
    throw new DecodeLimitError(maximum, 'maxMimeWords');
  const decoded = tryDecodeMimeWord(input, strict, options);
  return finishHeader(decoded ?? copyText(input), strict, options);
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

function isSeparator(char: string, strict: boolean) {
  if (char === ' ' || char === '\t' || char === '\r' || char === '\n')
    return true;
  if (char > ' ' && char <= '~') return false;
  if (!/\s/.test(char)) return false;
  if (strict) throw new SyntaxError('Invalid MIME word separator');
  return true;
}

// Look for candidate starts without running a global regex over the message.
// Consume the entire atom so a malformed word cannot hide a nested match.
function* wordSpans(input: string, strict: boolean, maximum: number) {
  let count = 0;
  let start = 0;
  while ((start = input.indexOf('=?', start)) !== -1) {
    if (start && !isSeparator(input[start - 1], strict)) {
      start += 2;
      continue;
    }
    if (++count > maximum) throw new DecodeLimitError(maximum, 'maxMimeWords');
    let end = start + 2;
    while (end < input.length && !isSeparator(input[end], strict)) end++;
    yield { start, end };
    start = end;
  }
}

export function decodeMimeWords(
  input: string,
  options?: MimeWordOptions
): string {
  const strict = decodeMode(options) === 'strict';
  const maximum = wordBudget(input, options);
  let output = '';
  let lastDecodedEnd = 0;
  for (const { start, end } of wordSpans(input, strict, maximum)) {
    const decoded = tryDecodeMimeWord(input.slice(start, end), strict, options);
    if (decoded === undefined) continue;

    // Omit only the separator between two successfully decoded words.
    if (
      !lastDecodedEnd ||
      !isLinearWhitespace(input, lastDecodedEnd, start, strict)
    ) {
      output += copyText(input.slice(lastDecodedEnd, start));
    }
    output += decoded;
    lastDecodedEnd = end;
  }

  output += copyText(input.slice(lastDecodedEnd));
  return finishHeader(output, strict, options);
}

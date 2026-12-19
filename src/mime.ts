import { decodeMode, type DecodeOptions } from './policy.js';
import { decodeBase64Bytes, isBase64Word } from './base64.js';
import { decodeQBytes } from './qp.js';
import { getTextDecoder } from './text.js';

export interface MimeWordOptions extends DecodeOptions {
  /** Lossless decoding for inspection only. Never insert this output into a header. */
  allowUnsafeControls?: boolean;
  /** Try this charset for unsupported labels. By default the word is preserved. */
  fallbackEncoding?: string;
  /** Accept encoded words beyond the RFC 2047 limit of 75 characters. */
  allowOverlongWords?: boolean;
}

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

function parseMimeWord(
  input: string,
  options?: MimeWordOptions
): ParsedMimeWord | undefined {
  if (input.length > 75 && !options?.allowOverlongWords) {
    return;
  }

  const match = MIME_WORD.exec(input);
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

export function decodeMimeWord(
  input: string,
  options?: MimeWordOptions
): string {
  const strict = decodeMode(options) === 'strict';
  return (
    tryDecodeMimeWord(input, strict, options) ??
    (strict ? checkHeaderText(input) : input)
  );
}

// Accept folded whitespace with either CRLF or LF, followed by space or tab.
function isLinearWhitespace(input: string, start: number, end: number) {
  for (let i = start; i < end; i++) {
    if (input[i] === ' ' || input[i] === '\t') continue;
    if (input[i] === '\r') i++;
    if (input[i] !== '\n' || ++i >= end) return false;
    if (input[i] !== ' ' && input[i] !== '\t') return false;
  }
  return end > start;
}

export function decodeMimeWords(
  input: string,
  options?: MimeWordOptions
): string {
  const strict = decodeMode(options) === 'strict';
  if (!input.includes('=?')) {
    return strict ? checkHeaderText(input) : input;
  }

  const atoms = /\S+/g;
  let output = '';
  let lastDecodedEnd = 0;
  let match;
  while ((match = atoms.exec(input))) {
    const atom = match[0];
    if (!atom.startsWith('=?')) continue;
    const decoded = tryDecodeMimeWord(atom, strict, options);
    if (decoded === undefined) continue;

    // Omit only the separator between two successfully decoded words.
    if (
      lastDecodedEnd === 0 ||
      !isLinearWhitespace(input, lastDecodedEnd, match.index)
    ) {
      output += input.slice(lastDecodedEnd, match.index);
    }
    output += decoded;
    lastDecodedEnd = atoms.lastIndex;
  }

  output += input.slice(lastDecodedEnd);
  return strict ? checkHeaderText(output) : output;
}

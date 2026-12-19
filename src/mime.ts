import { checkHeader } from './input.js';
import {
  booleanOption,
  stringOption,
  DecodeLimitError,
  DecodeSyntaxError,
  decodeMode,
  readLimit,
  type DecodeOptions,
} from './policy.js';
import { decodeBase64Bytes, isBase64Word } from './base64.js';
import { decodeQBytes } from './qp.js';
import { getTextDecoder } from './text.js';

export interface MimeWordOptions extends DecodeOptions {
  /** Preserve unsafe words (default), reject all controls, or allow inspection. */
  unsafeControls?: 'preserve' | 'reject' | 'allow';
  /** @deprecated Use unsafeControls instead. */
  allowUnsafeControls?: boolean;
  /** @deprecated Use unsafeControls instead. */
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

// Only legacy callers can inspect raw controls while preserving unsafe words.
function legacyControls(options?: MimeWordOptions) {
  const allow = booleanOption(
    'allowUnsafeControls',
    options?.allowUnsafeControls
  );
  const reject = booleanOption(
    'rejectUnsafeControls',
    options?.rejectUnsafeControls
  );
  if (allow === undefined && reject === undefined) return;
  if (allow) return reject ? 'reject' : 'allow';
  return reject === false ? 'allowPlain' : 'preserve';
}

function controlPolicy(strict: boolean, options?: MimeWordOptions) {
  const controls = options?.unsafeControls;
  const legacy = legacyControls(options);
  if (controls !== undefined) {
    if (
      controls !== 'preserve' &&
      controls !== 'reject' &&
      controls !== 'allow'
    )
      throw new TypeError(
        'Expected unsafeControls to be preserve, reject or allow'
      );
    if (legacy !== undefined)
      throw new TypeError(
        'Cannot combine unsafeControls with legacy control options'
      );
  }
  return strict ? 'reject' : (controls ?? legacy ?? 'preserve');
}

function headerPolicy(input: string, options?: MimeWordOptions) {
  checkHeader(input);
  const strict = decodeMode(options) === 'strict';
  const maximum = readLimit('maxHeaderLength', options?.maxHeaderLength);
  if (input.length > maximum)
    throw new DecodeLimitError(maximum, 'maxHeaderLength');

  const bidi = booleanOption('rejectBidiControls', options?.rejectBidiControls);
  const onBidiControl = options?.onBidiControl;
  if (onBidiControl !== undefined && typeof onBidiControl !== 'function')
    throw new TypeError('Expected onBidiControl to be a function');

  return {
    strict,
    maximum: readLimit('maxMimeWords', options?.maxMimeWords),
    allowOverlong: booleanOption(
      'allowOverlongWords',
      options?.allowOverlongWords
    ),
    fallback: stringOption('fallbackEncoding', options?.fallbackEncoding),
    controls: controlPolicy(strict, options),
    rejectBidi: strict || bidi !== false,
    onBidiControl,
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

function tryDecodeMimeWord(
  input: string,
  policy: HeaderPolicy,
  offset = 0
): string | undefined {
  const word = parseMimeWord(input, policy.allowOverlong);
  if (!word) {
    if (policy.strict && input.startsWith('=?'))
      throw new DecodeSyntaxError('MIME_WORD', offset);
    return;
  }

  let text: string;
  try {
    const decoder = getTextDecoder(word.charset, policy.fallback, true);
    if (!decoder) {
      if (policy.strict) throw new RangeError('Unsupported MIME charset');
      return;
    }
    const bytes = word.decodeBytes(word.value);
    if (policy.strict && decoder.encoding === 'iso-2022-jp')
      checkAsciiReset(bytes, offset);
    text = decoder.decode(bytes);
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

function finishHeader(text: string, policy: HeaderPolicy) {
  if (policy.controls === 'reject' || policy.controls === 'preserve') {
    const index = unsafeIndex(text);
    if (index >= 0)
      throw new DecodeSyntaxError('HEADER_CONTROL', index, 'output');
  }
  if (policy.onBidiControl || policy.rejectBidi) {
    const index = text.search(/\p{Bidi_Control}/u);
    if (index >= 0) {
      policy.onBidiControl?.(text.charCodeAt(index), index);
      if (policy.rejectBidi)
        throw new DecodeSyntaxError('HEADER_BIDI', index, 'output');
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

function isSeparator(input: string, offset: number, strict: boolean) {
  const char = input[offset];
  if (char === ' ' || char === '\t' || char === '\r' || char === '\n')
    return true;
  if (char > ' ' && char <= '~') return false;
  if (!/\s/.test(char)) return false;
  if (strict) throw new DecodeSyntaxError('MIME_SEPARATOR', offset);
  return true;
}

// Look for candidate starts without running a global regex over the message.
// Consume the entire atom so a malformed word cannot hide a nested match.
function scanWords(
  input: string,
  { strict, maximum }: HeaderPolicy,
  visit?: (start: number, end: number) => void
) {
  let count = 0;
  let start = 0;
  while ((start = input.indexOf('=?', start)) !== -1) {
    if (start && !isSeparator(input, start - 1, strict)) {
      start += 2;
      continue;
    }
    if (++count > maximum) throw new DecodeLimitError(maximum, 'maxMimeWords');
    let end = start + 2;
    while (end < input.length && !isSeparator(input, end, strict)) end++;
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
  scanWords(input, policy, (start, end) => {
    const decoded = tryDecodeMimeWord(input.slice(start, end), policy, start);
    if (decoded === undefined) return;

    // Omit only the separator between two successfully decoded words.
    if (
      !lastDecodedEnd ||
      !isLinearWhitespace(input, lastDecodedEnd, start, policy.strict)
    ) {
      output += copyText(input.slice(lastDecodedEnd, start));
    }
    output += decoded;
    lastDecodedEnd = end;
  });

  output += copyText(input.slice(lastDecodedEnd));
  return finishHeader(output, policy);
}

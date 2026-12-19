import { decodeBase64Bytes } from './base64.js';
import { decodeQBytes } from './qp.js';
import { getTextDecoder } from './text.js';

export interface MimeWordOptions {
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
  accepts: (value: string) =>
    value.length % 4 === 0 && /^[a-zA-Z0-9+/]+={0,2}$/.test(value),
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

function tryDecodeMimeWord(
  input: string,
  options?: MimeWordOptions
): string | undefined {
  const word = parseMimeWord(input, options);
  if (!word) {
    return;
  }

  try {
    const decoder = getTextDecoder(word.charset, {
      fallbackEncoding: options?.fallbackEncoding,
      fatal: true,
    });
    if (!decoder) return;

    return decoder.decode(word.decodeBytes(word.value));
  } catch {
    return undefined;
  }
}

export function decodeMimeWord(
  input: string,
  options?: MimeWordOptions
): string {
  return tryDecodeMimeWord(input, options) ?? input;
}

// Accept folded whitespace with either CRLF or LF, followed by space or tab.
const LINEAR_WHITESPACE = /^(?:\r?\n)?[ \t]+(?:\r?\n[ \t]+)*$/;

export function decodeMimeWords(
  input: string,
  options?: MimeWordOptions
): string {
  if (!input.includes('=?')) {
    return input;
  }

  const atoms = /\S+/g;
  let output = '';
  let lastDecodedEnd = 0;
  let match;
  while ((match = atoms.exec(input))) {
    const atom = match[0];
    if (!atom.startsWith('=?')) continue;
    const decoded = tryDecodeMimeWord(atom, options);
    if (decoded === undefined) continue;

    // Omit only the separator between two successfully decoded words.
    const gap = input.slice(lastDecodedEnd, match.index);
    if (lastDecodedEnd === 0 || !LINEAR_WHITESPACE.test(gap)) {
      output += gap;
    }
    output += decoded;
    lastDecodedEnd = atoms.lastIndex;
  }

  return output + input.slice(lastDecodedEnd);
}

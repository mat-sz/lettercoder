import { decodeBase64 } from './base64.js';
import { decodeQAndQP } from './qp.js';
import { decodeText } from './text.js';

export interface MimeWordOptions {
  /** Try this charset for unsupported labels. By default the word is preserved. */
  fallbackEncoding?: string;
  /** Accept encoded words beyond the RFC 2047 limit of 75 characters. */
  allowOverlongWords?: boolean;
}

const MIME_WORD = /^=\?([^?]+)\?([bq])\?([^?]+)\?=$/i;
const CHARSET =
  /^([a-z0-9!#$%&'+^_`{|}~-]+)(?:\*[a-z]{1,8}(?:-[a-z0-9]{1,8})*)?$/i;

function parseMimeWord(input: string, options?: MimeWordOptions) {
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

  const isBase64 = type.toLowerCase() === 'b';
  if (isBase64) {
    if (value.length % 4 !== 0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value)) {
      return;
    }
  } else if (!/^[!-~]+$/.test(value) || /=(?![0-9a-f]{2})/i.test(value)) {
    return;
  }

  return { charset, isBase64, value };
}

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
    const bytes = word.isBase64
      ? decodeBase64(word.value)
      : decodeQAndQP(word.value, undefined, true);
    return decodeText(bytes, word.charset, {
      fallbackEncoding: options?.fallbackEncoding,
      fatal: true,
    });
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

export function decodeMimeWords(
  input: string,
  options?: MimeWordOptions
): string {
  const normalized = input.replace(/\s+/g, ' ');
  if (!normalized.includes('=?')) {
    return normalized.trim();
  }
  const atoms = normalized.split(' ');
  let output = '';
  let wasMimeWord = false;

  for (const atom of atoms) {
    const decoded = tryDecodeMimeWord(atom, options);
    if (output !== '' && (!wasMimeWord || decoded === undefined)) {
      output += ' ';
    }
    output += decoded ?? atom;
    wasMimeWord = decoded !== undefined;
  }

  return output.trim();
}

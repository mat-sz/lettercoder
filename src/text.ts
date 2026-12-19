import { checkBytes } from './input.js';
import {
  booleanOption,
  stringOption,
  displayLabel,
  decodeMode,
  DecodeSyntaxError,
  own,
  type DecodeOptions,
  type DecodeMode,
} from './policy.js';

const MAX_CACHED_ENCODINGS = 128;
const MAX_UNSUPPORTED_LABELS = 256;
const MAX_CACHED_LABEL_LENGTH = 64;

export interface Decoder {
  /** WHATWG name, or us-ascii and utf-16 for the two local decoders. */
  readonly encoding: string;
  decode(bytes: Uint8Array): string;
}

// WHATWG TextDecoder maps ASCII to Windows-1252, which accepts high bytes.
function asciiDecoder(fatal: boolean): Decoder {
  const decoder = new TextDecoder('utf-8');
  return {
    encoding: 'us-ascii',
    decode(bytes) {
      let input = bytes;
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] <= 127) continue;
        if (fatal) throw new TypeError('Invalid US-ASCII byte');
        // UTF-8 produces exactly one replacement character for each 0xff.
        if (input === bytes) input = new Uint8Array(bytes);
        input[i] = 0xff;
      }
      return decoder.decode(input);
    },
  };
}

// Generic MIME UTF-16 uses the BOM on each payload and defaults to BE
// (RFC 2781 §4.3). The platform's "utf-16" alias always selects LE.
function utf16Decoder(fatal: boolean): Decoder {
  const be = new TextDecoder('utf-16be', { fatal });
  const le = new TextDecoder('utf-16le', { fatal });
  return {
    encoding: 'utf-16',
    decode(bytes) {
      const decoder = bytes[0] === 0xff && bytes[1] === 0xfe ? le : be;
      return decoder.decode(bytes);
    },
  };
}

// Each decode() is non-streaming. Never share a decoder between error modes.
interface Decoders {
  readonly label: string;
  strict?: Decoder | null;
  normal?: Decoder | null;
}

const utf8: Decoders = { label: 'utf-8' };
const decoders = new Map<string, Decoders>();
// Misses have their own budget so random charset names cannot evict decoders.
const unsupported = new Set<string>();
const missSlots: string[] = [];
let replacement = 0;

function rememberUnsupported(key: string) {
  if (missSlots.length < MAX_UNSUPPORTED_LABELS) {
    missSlots.push(key);
  } else {
    // Scatter evictions across slots. FIFO misses on every lookup when a
    // repeated sequence is just one label larger than the cache.
    replacement = (Math.imul(replacement, 1664525) + 1013904223) >>> 0;
    const slot = Math.floor((replacement / 2 ** 32) * MAX_UNSUPPORTED_LABELS);
    unsupported.delete(missSlots[slot]);
    missSlots[slot] = key;
  }
  unsupported.add(key);
}

const ASCII_LABEL =
  /^[\t\n\f\r ]*(?:us-ascii|ascii|ansi_x3\.4-1968|iso-ir-6|csascii|us|iso646-us|ibm367|cp367)[\t\n\f\r ]*$/i;

function createDecoder(label: string, fatal: boolean): Decoder | null {
  if (ASCII_LABEL.test(label)) return asciiDecoder(fatal);
  try {
    if (/^[\t\n\f\r ]*utf-16[\t\n\f\r ]*$/i.test(label))
      return utf16Decoder(fatal);
    return new TextDecoder(label, { fatal });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function cachedDecoder(label: string, fatal: boolean): Decoder | null {
  const mode = fatal ? 'strict' : 'normal';
  let key = label === 'UTF-8' ? 'utf-8' : label;
  let entry = key === 'utf-8' ? utf8 : decoders.get(key);
  if (entry === undefined) {
    if (unsupported.has(key)) return null;
    if (key.length > MAX_CACHED_LABEL_LENGTH) return createDecoder(key, fatal);
    // Detach short labels before both the regex and the cache. Either can
    // retain a sliced string's entire source message on V8.
    key = key.split('').join('');
    if (!/^[\x20-\x7e]*$/.test(key)) return createDecoder(key, fatal);
    const normalized = key.trim().toLowerCase();
    if (normalized !== key) {
      key = normalized;
      entry = key === 'utf-8' ? utf8 : decoders.get(key);
      if (unsupported.has(key)) return null;
    }
  }

  if (entry) {
    // A hit can still require the other error mode. Use the cache's copy
    // even when the caller supplied a slice of a different message.
    if (entry[mode] === undefined)
      entry[mode] = createDecoder(entry.label, fatal);
    return entry[mode];
  }

  const decoder = createDecoder(key, fatal);
  if (!decoder) {
    rememberUnsupported(key);
    return null;
  }
  // UTF-8 always has a dedicated slot.
  if (decoders.size >= MAX_CACHED_ENCODINGS - 1) {
    const [oldest] = decoders.keys();
    decoders.delete(oldest);
  }
  decoders.set(key, { label: key, [mode]: decoder });
  return decoder;
}

export interface TextDecodeOptions extends DecodeOptions {
  /** Use this charset when the declared charset is unsupported or not allowed. */
  fallbackEncoding?: string;
  /** Throw on invalid byte sequences instead of inserting replacement characters. */
  fatal?: boolean;
  /**
   * Only decode these charsets. Labels are resolved to their encoding, so
   * 'latin1' also allows 'iso-8859-1' and 'windows-1252'. Other declared
   * charsets are treated as unsupported. The fallback encoding is not checked.
   */
  allowedCharsets?: readonly string[];
}

/** Resolve an allowlist of charset labels to their encoding names. */
export function charsetAllowlist(
  labels: readonly string[] | undefined
): ReadonlySet<string> | undefined {
  if (labels === undefined) return;
  if (!Array.isArray(labels))
    throw new TypeError('Expected allowedCharsets to be an array of strings');
  const allowed = new Set<string>();
  for (const label of labels) {
    if (typeof label !== 'string')
      throw new TypeError('Expected allowedCharsets to be an array of strings');
    const decoder = cachedDecoder(label, false);
    if (!decoder)
      throw new RangeError(
        `Unsupported encoding in allowedCharsets: ${displayLabel(label)}`
      );
    allowed.add(decoder.encoding);
  }
  return allowed;
}

export function getTextDecoder(
  encoding: string | undefined,
  fallback: string | undefined,
  fatal = false,
  allowed?: ReadonlySet<string>
): Decoder | null {
  if (!encoding && fallback) return cachedDecoder(fallback, fatal);
  let decoder = cachedDecoder(encoding || 'utf-8', fatal);
  if (decoder && allowed && !allowed.has(decoder.encoding)) decoder = null;
  return !decoder && fallback ? cachedDecoder(fallback, fatal) : decoder;
}

/**
 * Run a decoder and report invalid byte sequences as DecodeSyntaxError.
 * The platform decoder does not report a position, so the offset is the
 * start of the failing body or MIME word.
 */
export function runDecoder(
  decoder: Decoder,
  bytes: Uint8Array,
  fatal: boolean,
  offset = 0
): string {
  try {
    return decoder.decode(bytes);
  } catch (error) {
    if (fatal && error instanceof TypeError)
      throw new DecodeSyntaxError('CHARSET_DATA', offset, 'input', error);
    throw error;
  }
}

export function decodeText(
  bytes: Uint8Array,
  encoding?: string,
  options?: TextDecodeOptions
): string {
  checkBytes(bytes);
  return decodeCharset(
    bytes,
    stringOption('encoding', encoding),
    textPolicy(decodeMode(options), options)
  );
}

export function textPolicy(mode: DecodeMode, options?: TextDecodeOptions) {
  const fatal = booleanOption('fatal', own(options, 'fatal'));
  return {
    fallback: stringOption(
      'fallbackEncoding',
      own(options, 'fallbackEncoding')
    ),
    fatal: mode === 'strict' || fatal === true,
    allowed: charsetAllowlist(own(options, 'allowedCharsets')),
  };
}

export function decodeCharset(
  bytes: Uint8Array,
  encoding: string | undefined,
  { fallback, fatal, allowed }: ReturnType<typeof textPolicy>
): string {
  const decoder = getTextDecoder(encoding, fallback, fatal, allowed);
  if (!decoder) {
    const label = displayLabel(fallback || encoding || '');
    if (!fallback && allowed && getTextDecoder(encoding, undefined))
      throw new RangeError(`Disallowed encoding: ${label}`);
    throw new RangeError(`Unsupported encoding: ${label}`);
  }
  return runDecoder(decoder, bytes, fatal);
}

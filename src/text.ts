import { decodeMode, type DecodeOptions } from './policy.js';

const MAX_CACHED_ENCODINGS = 128;
const MAX_CACHED_LABEL_LENGTH = 64;

interface Decoder {
  decode(bytes: Uint8Array): string;
}

// WHATWG TextDecoder maps ASCII to Windows-1252, which accepts high bytes.
function asciiDecoder(fatal: boolean): Decoder {
  const decoder = new TextDecoder('utf-8');
  return {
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
const decoders = new Map<string, Decoders | null>();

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
    if (key.length > MAX_CACHED_LABEL_LENGTH) return createDecoder(key, fatal);
    // Detach short labels before both the regex and the cache. Either can
    // retain a sliced string's entire source message on V8.
    key = key.split('').join('');
    if (!/^[\x20-\x7e]*$/.test(key)) return createDecoder(key, fatal);
    const normalized = key.trim().toLowerCase();
    if (normalized !== key) {
      key = normalized;
      entry = key === 'utf-8' ? utf8 : decoders.get(key);
    }
  }

  if (entry === null) return null;
  if (entry) {
    // A hit can still require the other error mode. Use the cache's copy
    // even when the caller supplied a slice of a different message.
    if (entry[mode] === undefined)
      entry[mode] = createDecoder(entry.label, fatal);
    return entry[mode];
  }

  const decoder = createDecoder(key, fatal);
  // Reserve one slot for UTF-8 so unknown labels cannot evict it.
  if (decoders.size >= MAX_CACHED_ENCODINGS - 1) {
    const [oldest] = decoders.keys();
    decoders.delete(oldest);
  }
  decoders.set(key, decoder ? { label: key, [mode]: decoder } : null);
  return decoder;
}

export interface TextDecodeOptions extends DecodeOptions {
  /** Use this charset when the declared charset is unsupported. */
  fallbackEncoding?: string;
  /** Throw on invalid byte sequences instead of inserting replacement characters. */
  fatal?: boolean;
}

export function getTextDecoder(
  encoding: string | undefined,
  fallback: string | undefined,
  fatal = false
): Decoder | null {
  if (!encoding && fallback) return cachedDecoder(fallback, fatal);
  const decoder = cachedDecoder(encoding ?? 'utf-8', fatal);
  return !decoder && fallback ? cachedDecoder(fallback, fatal) : decoder;
}

export function decodeText(
  bytes: Uint8Array,
  encoding?: string,
  options?: TextDecodeOptions
): string {
  const decoder = getTextDecoder(
    encoding,
    options?.fallbackEncoding,
    decodeMode(options) === 'strict' || options?.fatal === true
  );
  if (!decoder) {
    throw new RangeError(
      `Unsupported encoding: ${options?.fallbackEncoding || encoding}`
    );
  }
  return decoder.decode(bytes);
}

const MAX_CACHED_ENCODINGS = 128;
const MAX_CACHED_LABEL_LENGTH = 64;

// Each decode() is non-streaming. Never share a decoder between error modes.
interface Decoders {
  strict?: TextDecoder;
  normal?: TextDecoder;
}

const decoders = new Map<string, Decoders | null>();

function createDecoder(label: string, fatal: boolean): TextDecoder | null {
  try {
    return new TextDecoder(label, { fatal });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function cachedDecoder(label: string, fatal: boolean): TextDecoder | null {
  let key = 'utf-8';
  if (label !== 'utf-8' && label !== 'UTF-8') {
    // Avoid retaining oversized labels or folding non-ASCII text into ASCII keys.
    if (
      label.length > MAX_CACHED_LABEL_LENGTH ||
      !/^[\x20-\x7e]*$/.test(label)
    ) {
      return createDecoder(label, fatal);
    }
    key = label.trim().toLowerCase();
  }

  const mode = fatal ? 'strict' : 'normal';
  const entry = decoders.get(key);
  if (entry === null) return null;
  if (entry) {
    return (entry[mode] ??= new TextDecoder(key, { fatal }));
  }

  const decoder = createDecoder(key, fatal);
  if (decoders.size >= MAX_CACHED_ENCODINGS) {
    const oldest = decoders.keys().next().value;
    if (oldest !== undefined) decoders.delete(oldest);
  }
  decoders.set(key, decoder ? { [mode]: decoder } : null);
  return decoder;
}

export function isSupportedEncoding(encoding: string): boolean {
  return cachedDecoder(encoding, false) !== null;
}

export interface TextDecodeOptions {
  /** Use this charset when the declared charset is unsupported. */
  fallbackEncoding?: string;
  /** Throw on invalid byte sequences instead of inserting replacement characters. */
  fatal?: boolean;
}

export function getTextDecoder(
  encoding?: string,
  options?: TextDecodeOptions
): TextDecoder | null {
  const fatal = options?.fatal ?? false;
  const fallback = options?.fallbackEncoding;
  if (!encoding && fallback) return cachedDecoder(fallback, fatal);
  const decoder = cachedDecoder(encoding ?? 'utf-8', fatal);
  return !decoder && fallback ? cachedDecoder(fallback, fatal) : decoder;
}

export function decodeText(
  bytes: Uint8Array,
  encoding?: string,
  options?: TextDecodeOptions
): string {
  const decoder = getTextDecoder(encoding, options);
  if (!decoder) {
    throw new RangeError(
      `Unsupported encoding: ${options?.fallbackEncoding || encoding}`
    );
  }
  return decoder.decode(bytes);
}

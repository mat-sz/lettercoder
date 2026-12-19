const MAX_CACHED_ENCODINGS = 128;
const MAX_CACHED_LABEL_LENGTH = 64;

// Each decode() is non-streaming. Never share a decoder between error modes.
interface Decoders {
  strict?: TextDecoder;
  normal?: TextDecoder;
}

const utf8: Decoders = {};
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
  const mode = fatal ? 'strict' : 'normal';
  let key = label === 'UTF-8' ? 'utf-8' : label;
  let entry = key === 'utf-8' ? utf8 : decoders.get(key);
  if (entry === undefined) {
    // Normalize only on a miss. Never cache oversized or non-ASCII labels.
    if (key.length > MAX_CACHED_LABEL_LENGTH || !/^[\x20-\x7e]*$/.test(key)) {
      return createDecoder(label, fatal);
    }
    const normalized = key.trim().toLowerCase();
    if (normalized !== key) {
      key = normalized;
      entry = key === 'utf-8' ? utf8 : decoders.get(key);
    }
  }

  if (entry === null) return null;
  if (entry) {
    return (entry[mode] ??= new TextDecoder(key, { fatal }));
  }

  const decoder = createDecoder(key, fatal);
  // Reserve one slot for UTF-8 so unknown labels cannot evict it.
  if (decoders.size >= MAX_CACHED_ENCODINGS - 1) {
    const [oldest] = decoders.keys();
    decoders.delete(oldest);
  }
  decoders.set(key, decoder ? { [mode]: decoder } : null);
  return decoder;
}

export interface TextDecodeOptions {
  /** Use this charset when the declared charset is unsupported. */
  fallbackEncoding?: string;
  /** Throw on invalid byte sequences instead of inserting replacement characters. */
  fatal?: boolean;
}

export function getTextDecoder(
  encoding: string | undefined,
  fallback: string | undefined,
  fatal = false
): TextDecoder | null {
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
    options?.fatal
  );
  if (!decoder) {
    throw new RangeError(
      `Unsupported encoding: ${options?.fallbackEncoding || encoding}`
    );
  }
  return decoder.decode(bytes);
}

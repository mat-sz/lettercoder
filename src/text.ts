const MAX_CACHED_ENCODINGS = 128;
const MAX_CACHED_LABEL_LENGTH = 64;
const supportedEncodings = new Map<string, boolean>();

export function isSupportedEncoding(encoding: string): boolean {
  const key = encoding.trim().toLowerCase();
  let supported = supportedEncodings.get(key);
  if (supported !== undefined) {
    return supported;
  }

  try {
    new TextDecoder(key);
    supported = true;
  } catch {
    supported = false;
  }

  if (key.length > MAX_CACHED_LABEL_LENGTH) {
    return supported;
  }
  if (supportedEncodings.size >= MAX_CACHED_ENCODINGS) {
    const oldest = supportedEncodings.keys().next().value;
    if (oldest !== undefined) {
      supportedEncodings.delete(oldest);
    }
  }
  supportedEncodings.set(key, supported);

  return supported;
}

export interface TextDecodeOptions {
  /** Use this charset when the declared charset is unsupported. */
  fallbackEncoding?: string;
  /** Throw on invalid byte sequences instead of inserting replacement characters. */
  fatal?: boolean;
}

export function decodeText(
  bytes: Uint8Array,
  encoding?: string,
  options?: TextDecodeOptions
): string {
  const fallback = options?.fallbackEncoding;
  const label =
    fallback && (!encoding || !isSupportedEncoding(encoding))
      ? fallback
      : encoding;
  return new TextDecoder(label, { fatal: options?.fatal }).decode(bytes);
}

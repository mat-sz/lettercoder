export type DecodeMode = 'strict' | 'permissive';

export interface DecodeOptions {
  /** Strict validation or explicit recovery. Defaults to permissive. */
  mode?: DecodeMode;
}

export function decodeMode(options?: DecodeOptions): DecodeMode {
  const mode = options?.mode;
  if (mode !== undefined && mode !== 'strict' && mode !== 'permissive')
    throw new TypeError('Expected strict or permissive decoding mode');
  return mode ?? 'permissive';
}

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

export interface BodyDecodeOptions extends DecodeOptions {
  /** Maximum transfer-decoded bytes, cumulative across streaming writes. */
  maxDecodedBytes?: number;
}

export class DecodeLimitError extends RangeError {
  constructor(public readonly maximum: number) {
    super(`maxDecodedBytes limit of ${maximum} exceeded`);
    this.name = 'DecodeLimitError';
  }
}

export function decodedLimit(options?: BodyDecodeOptions): number {
  const max = options?.maxDecodedBytes;
  if (max === undefined) return Infinity;
  if (!Number.isSafeInteger(max) || max < 0)
    throw new RangeError(
      'Expected maxDecodedBytes to be a nonnegative safe integer'
    );
  return max;
}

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

type LimitName = 'maxDecodedBytes' | 'maxHeaderLength' | 'maxMimeWords';

export class DecodeLimitError extends RangeError {
  constructor(
    public readonly maximum: number,
    public readonly limit: LimitName = 'maxDecodedBytes'
  ) {
    super(`${limit} limit of ${maximum} exceeded`);
    this.name = 'DecodeLimitError';
  }
}

export function decodedLimit(options?: BodyDecodeOptions): number {
  return readLimit('maxDecodedBytes', options?.maxDecodedBytes);
}

export function readLimit(name: LimitName, max?: number): number {
  if (max === undefined) return Infinity;
  if (!Number.isSafeInteger(max) || max < 0)
    throw new RangeError(`Expected ${name} to be a nonnegative safe integer`);
  return max;
}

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
  /** Maximum encoded input length, cumulative across streaming writes. */
  maxEncodedLength?: number;
  /** Reject an unrecognized transfer encoding instead of passing it through. */
  rejectUnknownTransferEncoding?: boolean;
}

/** Conservative limits for decoding untrusted message bodies. */
export const UNTRUSTED_BODY_OPTIONS = Object.freeze({
  mode: 'strict' as const,
  maxDecodedBytes: 16 * 1024 * 1024,
  maxEncodedLength: 24 * 1024 * 1024,
  rejectUnknownTransferEncoding: true,
});

type LimitName =
  | 'maxDecodedBytes'
  | 'maxEncodedLength'
  | 'maxHeaderLength'
  | 'maxMimeWords';

const limitErrorBrand = Symbol.for('lettercoder.DecodeLimitError');

export class DecodeLimitError extends RangeError {
  constructor(
    public readonly maximum: number,
    public readonly limit: LimitName = 'maxDecodedBytes'
  ) {
    super(`${limit} limit of ${maximum} exceeded`);
    this.name = 'DecodeLimitError';
    Object.defineProperty(this, limitErrorBrand, { value: true });
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    return (
      value instanceof RangeError &&
      Reflect.get(value, limitErrorBrand) === true
    );
  }
}

export function decodedLimit(options?: BodyDecodeOptions): number {
  return readLimit('maxDecodedBytes', options?.maxDecodedBytes);
}

export function encodedLimit(options?: BodyDecodeOptions): number {
  return readLimit('maxEncodedLength', options?.maxEncodedLength);
}

export function checkEncodedLength(length: number, maximum: number): void {
  if (length > maximum) throw new DecodeLimitError(maximum, 'maxEncodedLength');
}

export function readLimit(name: LimitName, max?: number): number {
  if (max === undefined) return Infinity;
  if (!Number.isSafeInteger(max) || max < 0)
    throw new RangeError(`Expected ${name} to be a nonnegative safe integer`);
  return max;
}

export type DecodeMode = 'strict' | 'permissive';

export interface DecodeOptions {
  /** Strict validation or explicit recovery. Defaults to permissive. */
  mode?: DecodeMode;
}

export function decodeMode(options?: DecodeOptions): DecodeMode {
  if (
    options !== undefined &&
    (options === null || typeof options !== 'object' || Array.isArray(options))
  )
    throw new TypeError('Expected a decoding options object');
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
    if (this !== DecodeLimitError)
      return Function.prototype[Symbol.hasInstance].call(this, value);
    return (
      value instanceof RangeError &&
      Reflect.get(value, limitErrorBrand) === true
    );
  }
}

export function booleanOption(name: string, value?: boolean) {
  if (value !== undefined && typeof value !== 'boolean')
    throw new TypeError(`Expected ${name} to be a boolean`);
  return value;
}

export function stringOption(name: string, value?: string) {
  if (value !== undefined && typeof value !== 'string')
    throw new TypeError(`Expected ${name} to be a string`);
  return value;
}

// Bound diagnostics and keep untrusted labels on one printable ASCII line.
export function displayLabel(label: string) {
  const prefix = label
    .slice(0, 64)
    .replace(
      /[^\x20-\x7e]/g,
      char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')
    );
  return label.length > 64 ? prefix + '...' : prefix;
}

export function bodyPolicy(options?: BodyDecodeOptions) {
  return {
    mode: decodeMode(options),
    maxDecodedBytes: readLimit('maxDecodedBytes', options?.maxDecodedBytes),
    maxEncodedLength: readLimit('maxEncodedLength', options?.maxEncodedLength),
    rejectUnknownTransferEncoding: booleanOption(
      'rejectUnknownTransferEncoding',
      options?.rejectUnknownTransferEncoding
    ),
  };
}

export function checkEncodedLength(
  length: number,
  maximum: number,
  consumed = 0
): void {
  if (length > maximum - consumed)
    throw new DecodeLimitError(maximum, 'maxEncodedLength');
}

export function readLimit(name: LimitName, max?: number): number {
  if (max === undefined) return Infinity;
  if (!Number.isSafeInteger(max) || max < 0)
    throw new RangeError(`Expected ${name} to be a nonnegative safe integer`);
  return max;
}

const syntaxMessages = {
  BASE64_DIGIT: 'Invalid Base64 body',
  BASE64_PADDING: 'Invalid Base64 padding',
  BASE64_TRAILING_DATA: 'Base64 data after padding',
  BASE64_EMPTY: 'Base64 body contains no digits',
  QP_LINE_LENGTH: 'Quoted-printable line exceeds 76 characters',
  QP_LINE_ENDING: 'Invalid quoted-printable line ending',
  QP_LOWERCASE: 'Lowercase quoted-printable escape',
  QP_INCOMPLETE: 'Incomplete quoted-printable escape',
  QP_ESCAPE: 'Invalid quoted-printable escape',
  QP_LITERAL: 'Invalid quoted-printable literal',
  INVALID_7BIT: 'Invalid 7bit body',
  INVALID_8BIT: 'Invalid 8bit body',
  MIME_WORD: 'Invalid MIME word',
  MIME_SEPARATOR: 'Invalid MIME word separator',
  MIME_ASCII_RESET: 'ISO-2022-JP word must end in ASCII mode',
  HEADER_CONTROL: 'Unsafe control character in header',
  HEADER_BIDI: 'Bidi control character in header',
};

const syntaxErrorBrand = Symbol.for('lettercoder.DecodeSyntaxError');

/** Zero-based input position, or output position for final header checks. */
export class DecodeSyntaxError extends SyntaxError {
  constructor(
    public readonly code: keyof typeof syntaxMessages,
    public readonly offset: number,
    public readonly source: 'input' | 'output' = 'input'
  ) {
    super(syntaxMessages[code]);
    this.name = 'DecodeSyntaxError';
    Object.defineProperty(this, syntaxErrorBrand, { value: true });
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    if (this !== DecodeSyntaxError)
      return Function.prototype[Symbol.hasInstance].call(this, value);
    return (
      value instanceof SyntaxError &&
      Reflect.get(value, syntaxErrorBrand) === true
    );
  }
}

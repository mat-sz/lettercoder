// Compiled as both .mts and .cts against the installed declarations.
import {
  createBase64Decoder,
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeMimeWords,
  decodeQuotedPrintable,
  decodeTransferEncoding,
  DecodeLimitError,
  encodeQuotedPrintable,
  type BodyDecodeOptions,
  type BodyDecoder,
  type DecodeOptions,
  type DecodedBytes,
} from 'lettercoder';

const strict: DecodeOptions = { mode: 'strict' };
const encoded: string = encodeQuotedPrintable('café');
if (decodeQuotedPrintable(encoded, 'utf-8', strict) !== 'café')
  throw new Error('Failed to round-trip quoted-printable text');

const view = new TextEncoder().encode('!YQ==!').subarray(1, 5);
const text: string = decodeBase64(view, 'utf-8', strict);
if (text !== 'a') throw new Error('Failed to decode a byte view');
if (decodeTransferEncoding(view, 'binary') !== view)
  throw new Error('Lost identity transfer view');

const base64: BodyDecoder = createBase64Decoder(strict);
const qp = createQuotedPrintableDecoder();
const bytes: DecodedBytes[] = [
  decodeBase64(view),
  decodeQuotedPrintable('=62'),
  decodeTransferEncoding('Yw==', 'Base64', strict),
  base64.write('ZA'),
  base64.write('=='),
  base64.end(),
  qp.write('=6'),
  qp.write('5'),
  qp.end(),
];
if (
  new Blob(bytes).size !== 5 ||
  String.fromCharCode(...bytes.flatMap(b => [...b])) !== 'abcde'
)
  throw new Error('Expected decoded bytes for abcde');

if (decodeMimeWords('=?utf-8?Q?caf?= =?utf-8?B?w6k=?=') !== 'café')
  throw new Error('Failed to decode adjacent MIME words');

const budget: BodyDecodeOptions = { ...strict, maxDecodedBytes: 1 };
if (decodeBase64(view, budget)[0] !== 97) throw new Error('Expected one byte');
try {
  decodeTransferEncoding('=61=62', 'quoted-printable', budget);
  throw new Error('Expected the transfer limit to be enforced');
} catch (error) {
  if (!(error instanceof DecodeLimitError) || error.maximum !== 1) throw error;
}

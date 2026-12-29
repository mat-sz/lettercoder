<h1 align="center">
  lettercoder
</h1>

<p align="center">
<img alt="workflow" src="https://img.shields.io/github/actions/workflow/status/mat-sz/lettercoder/node.js.yml?branch=master">
<a href="https://npmjs.com/package/lettercoder">
<img alt="npm" src="https://img.shields.io/npm/v/lettercoder">
<img alt="npm" src="https://img.shields.io/npm/dw/lettercoder">
<img alt="NPM" src="https://img.shields.io/npm/l/lettercoder">
</a>
</p>

**lettercoder** is an isomorphic TypeScript library for decoding e-mail and encoding quoted-printable bodies.

The following RFCs are supported by lettercoder:

- [RFC 2045](https://tools.ietf.org/html/rfc2045.html) (Base64 and Quoted-Printable)
- [RFC 2047](https://tools.ietf.org/html/rfc2047.html) (MIME Words)

## Usage

### Decoding untrusted mail

After parsing the message structure, use the header and body presets to enable strict validation and limit the work per field or attachment.

```ts
import {
  decodeMimeWords,
  decodeTransferEncoding,
  UNTRUSTED_BODY_OPTIONS,
  UNTRUSTED_HEADER_OPTIONS,
} from 'lettercoder';

const subject = decodeMimeWords('=?utf-8?Q?Hello?=', UNTRUSTED_HEADER_OPTIONS);
const bytes = decodeTransferEncoding(
  'SGVsbG8=',
  'base64',
  UNTRUSTED_BODY_OPTIONS
);
```

Without options, decoding is permissive but bounded. Bodies are limited to 16 MiB decoded and 24 MiB encoded, unknown transfer encodings are rejected, and headers are limited to 8192 code units and 128 candidate words. The presets add strict validation. Pass `Infinity` to remove a limit, for example for a trusted attachment larger than 16 MiB. Apply a separate cumulative budget across parts of the same message.

Options are read from the object's own properties only. Inherited values, including any added to `Object.prototype`, are ignored, so prototype pollution elsewhere in an application cannot loosen decoding policy. Options built with `Object.create(defaults)` therefore have no effect: spread them instead (`{ ...defaults, mode: 'strict' }`).

### Decoding policies

**Permissive mode is the default.** Pass `{ mode: 'strict' }` to reject malformed input, or `{ mode: 'permissive' }` to request recovery explicitly.

| Input                                      | Permissive (default)                                                                                  | Strict                                                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Base64 body                                | Skips stray non-alphabet characters, accepts omitted padding and decodes concatenated padded segments | Rejects stray characters, missing padding and data after padding                                                                               |
| Quoted-printable body                      | Preserves malformed escapes and literal bytes                                                         | Rejects malformed escapes, lowercase hex escapes, lines over 76 characters, bare CR or LF, and unescaped bytes outside printable ASCII and tab |
| Text with invalid bytes                    | Inserts `�` for invalid sequences                                                                     | Throws `DecodeSyntaxError` with code `CHARSET_DATA`                                                                                            |
| Malformed, undecodable or unsafe MIME word | Leaves the word encoded                                                                               | Throws on the offending word                                                                                                                   |

Both header modes reject unsafe controls and Unicode bidi controls in the final result by default. Both body modes reject unsupported transfer encoding labels by default; in permissive mode, set `rejectUnknownTransferEncoding: false` to pass them through.

```ts
import {
  decodeBase64,
  decodeQuotedPrintable,
  decodeTransferEncoding,
} from 'lettercoder';

decodeBase64('SGVs!!!!bG8=', 'utf-8'); // Hello
decodeBase64('YQ==', { mode: 'strict' }); // Uint8Array [97]
decodeQuotedPrintable('price=3D5', 'utf-8', { mode: 'strict' }); // price=5
decodeTransferEncoding('YQ', 'base64', { mode: 'permissive' }); // Uint8Array [97]
```

For byte output, pass options as the second argument to the format-specific decoders. You can also pass a missing charset as `null` or `undefined` and supply options as the third argument. For text output, pass them after the charset. The same mode applies to both transfer decoding and charset conversion. With a charset, you can also pass `fallbackEncoding`, restrict charsets with `allowedCharsets`, or set `fatal: true` to validate text while keeping permissive transfer decoding. An empty charset (`''`) is treated like a missing one. The streaming factories take options when you create the decoder.

### Error locations

Parser syntax failures throw `DecodeSyntaxError`, a subclass of `SyntaxError`. Its `code` identifies the reason, such as `BASE64_PADDING`, `QP_LINE_LENGTH`, or `MIME_WORD`. The zero-based `offset` counts bytes for byte views and UTF-16 code units for strings. Streams count from the first write, and an incomplete sequence detected at the end points to the input length.

When `source` is `'input'`, the offset refers to the encoded input. A failure within a MIME word points to the start of that word. When `source` is `'output'`, the offset identifies a control, bidi or invisible character in the decoded header.

Invalid byte sequences found during fatal charset conversion throw `DecodeSyntaxError` with code `CHARSET_DATA`. The platform decoder does not report a position, so the offset points to the start of the MIME word, or is `0` for body text. The platform's error is available as `cause`. Size limits, invalid argument types and unsupported or disallowed charsets retain their own error types.

### String with mixed MIME words and regular words (RFC 2047)

`decodeMimeWords` preserves safe whitespace in plain text and inside decoded words. It removes spaces, tabs, and folded whitespace only between adjacent words that both decode successfully. Raw CR or LF that remains in the result throws by default. Unfold headers before decoding when necessary.

An encoded word must be separated from surrounding text by whitespace, or by delimiters allowed in structured headers: `(`, `,` or `;` before it, and `)`, `,`, `;` or `<` after it. This decodes words in comments and display names such as `(=?utf-8?Q?J=C3=B6rg?=)` and `=?utf-8?Q?J=C3=B6rg?=<j@example.com>`. Permissive mode also decodes words inside quoted strings such as `"=?utf-8?Q?J=C3=B6rg?="`, which RFC 2047 forbids but many mailers produce.

RFC 2047 requires each encoded word to contain whole characters, but some mailers split a multibyte character across adjacent words. Permissive mode converts adjacent words in the same encoding, separated only by whitespace, as one byte sequence. For example, `=?utf-8?Q?J=C3?= =?utf-8?Q?=B6rg?=` decodes to `Jörg`. If the combined sequence is invalid or contains an unsafe control, each word is converted on its own and failing words stay encoded. Generic UTF-16 words are always converted separately because each payload carries its own byte order mark. Strict mode converts every word separately.

```ts
import { decodeMimeWords } from 'lettercoder';

decodeMimeWords('=?ISO-8859-1?Q?a?= b'); // a b
```

### One MIME word (RFC 2047)

```ts
import { decodeMimeWord } from 'lettercoder';

decodeMimeWord('=?ISO-8859-1?Q?a?='); // a
```

### MIME word options

`decodeMimeWord` and `decodeMimeWords` preserve words with unknown charsets or invalid byte sequences by default. Set `fallbackEncoding` to try another charset for unsupported labels. Set `allowOverlongWords` to accept otherwise valid words longer than 75 characters.

Set `allowedCharsets` to decode only the charsets you expect, for example `['utf-8', 'us-ascii', 'iso-8859-1']`. Labels resolve to their WHATWG encoding, so `'iso-8859-1'` also allows `latin1` and `windows-1252`. Any other declared charset is treated as unsupported: the word stays encoded, `fallbackEncoding` is tried if set, and strict mode throws `RangeError`. The same option applies to body text, where a missing charset counts as UTF-8. An unknown label in the list throws `RangeError`. The allowlist narrows the decoding surface, for example by excluding stateful encodings such as ISO-2022-JP.

```ts
import { decodeMimeWords } from 'lettercoder';

decodeMimeWords('=?x-unknown?Q?caf=C3=A9?=', { fallbackEncoding: 'utf-8' }); // café
```

A word declared as US-ASCII must contain only bytes from 0 to 127. MIME decoding preserves the original word on a violation. For body text, `decodeText` replaces each invalid ASCII byte with `�` by default and throws a `DecodeSyntaxError` with `{ mode: 'strict' }` or `{ fatal: true }`. Either setting enables fatal charset validation.

For generic `UTF-16`, the decoder checks each payload for a byte order mark and assumes big-endian order when it is absent, following [RFC 2781 §4.3](https://www.rfc-editor.org/rfc/rfc2781.html#section-4.3). Use `UTF-16LE` for little-endian data without a byte order mark. Other than generic UTF-16 and the ASCII checks above, charset support follows the platform's WHATWG `TextDecoder`. For example, `ISO-8859-1` uses the Windows-1252 mapping.

### Header limits

Both MIME decoders accept `maxHeaderLength` in UTF-16 code units and `maxMimeWords` in candidate words. Both are nonnegative safe integers, default to 8192 and 128, and accept `Infinity` to remove the limit. A word beginning with `=?` at a word boundary counts even if malformed, overlong or unsupported. With a candidate limit, `decodeMimeWord` counts candidates throughout its argument but still decodes only a single complete word. The limits bound scanning and charset lookup work. `UNTRUSTED_HEADER_OPTIONS` adds strict validation to the same limits. Raise them for long address lists.

```ts
import { decodeMimeWords } from 'lettercoder';

const to = '=?utf-8?Q?hello?= <a@example.com>';
decodeMimeWords(to, { maxHeaderLength: 65536, maxMimeWords: 1024 });
```

Exceeding either limit throws `DecodeLimitError` in both modes. Its `limit` property names the option and `maximum` gives the configured value. Body byte limits apply separately.

### Header safety

Decode MIME words **after** parsing the header structure. By default, words that would introduce CR, LF, NUL, other C0 controls except tab, DEL, C1 controls or Unicode line and paragraph separators stay encoded. The check runs after charset conversion. Unsafe controls in plain text are rejected in both modes. Strict mode also throws when an encoded word decodes to an unsafe control.

Use `unsafeControls` to choose how permissive decoding handles unsafe controls.

| Value                  | Plain text       | Encoded word                    |
| ---------------------- | ---------------- | ------------------------------- |
| `'preserve'` (default) | Throws           | Keeps the original word encoded |
| `'reject'`             | Throws           | Throws                          |
| `'allow'`              | Returns controls | Decodes controls                |

Use `'allow'` only for inspection. Never insert inspection output directly into a header. Always serialize outgoing headers with a header serializer. Strict mode always rejects unsafe controls. Bidi controls have a separate policy.

```ts
import { decodeMimeWords } from 'lettercoder';

const word = '=?utf-8?Q?hello=0D=0ABcc=3A_other?=';
decodeMimeWords(word); // returns the original encoded word
decodeMimeWords(word, { mode: 'strict' }); // throws SyntaxError
decodeMimeWords('plain\r\nBcc: other'); // throws SyntaxError
```

The former options `allowUnsafeControls` and `rejectUnsafeControls` have been removed, and passing either throws `TypeError`. Replace `allowUnsafeControls: true` with `unsafeControls: 'allow'`. The old `rejectUnsafeControls: false` mode, which returned raw controls from plain text while keeping unsafe words encoded, has no replacement: use `'allow'` for inspection or `'preserve'` for display. `isMimeWord` checks syntax alone.

Strict mode requires MIME whitespace or a structured-header delimiter around encoded words and CRLF for folds between them. Permissive mode also accepts Unicode whitespace and quotes as word boundaries and LF-only folds.

Unicode bidirectional controls in either plain or decoded text throw by default, including in strict mode. To inspect them in permissive mode, set `rejectBidiControls: false`. Pass `onBidiControl(codePoint, index)` to observe the first such control; the callback runs before rejection, and an error thrown by it propagates. The index counts UTF-16 code units.

Invisible characters, such as zero-width spaces, soft hyphens, Hangul fillers and tag characters, can hide text in a display name or subject (`pay\u200Bpal`). Set `rejectInvisibleCharacters: true` to reject them with code `HEADER_INVISIBLE`, or pass `onInvisibleCharacter(codePoint, index)` to observe the first one. This covers Unicode default-ignorable code points other than bidi controls. Joiners and variation selectors are allowed in emoji sequences and in scripts that use them, so emoji sequences, Persian, Indic, Mongolian and CJK variation text still decode. Tag characters are allowed only inside valid subdivision flags. The check is off by default and is not part of `UNTRUSTED_HEADER_OPTIONS`, because it rejects whole headers; enable it where headers are displayed to people.

### Transfer encoding

`decodeBase64`, `decodeQuotedPrintable`, and `decodeTransferEncoding` accept a string or a `Uint8Array`, including Node.js buffers and subarray views. Use `new Uint8Array(buffer)` to pass an `ArrayBuffer`. Unsupported input types and detached views throw `TypeError`. Keep the bytes and view length stable until each call returns. Decoding can read the same input more than once, so synchronize writers to shared memory or pass a private copy. Identity transfers retain the original view.

The two format-specific decoders return a fresh `Uint8Array<ArrayBuffer>` by default and text when you supply a charset.

```ts
import { base64DecodedLength, decodeTransferEncoding } from 'lettercoder';

const input = new TextEncoder().encode('SGVs bG8=');
base64DecodedLength(input); // 5
const bytes = decodeTransferEncoding(input, 'base64');
new TextDecoder().decode(bytes); // Hello
```

`decodeTransferEncoding` handles Base64 and quoted-printable labels case-insensitively. Missing, 7bit, 8bit and binary encodings return the original input unchanged, including the same byte view. Under [RFC 2045 §§2.7–2.8](https://www.rfc-editor.org/rfc/rfc2045.html#section-2.7), strict 7bit and 8bit input must use CRLF line endings, contain no NULs and have at most 998 octets per line. A final unterminated line is allowed. String code units are limited to 127 for 7bit and 255 for 8bit. Missing and blank labels default to 7bit. Binary input has no line or character restrictions. Unknown labels throw `RangeError` by default. In permissive mode, set `rejectUnknownTransferEncoding: false` to return them unchanged; strict mode always rejects them. Charset conversion is a separate step.

`base64DecodedLength` estimates output size without allocating the decoded body. It follows the selected mode when counting characters. Strict mode stops at padding; permissive mode also counts later segments. Use it only for sizing. It does not validate the input.

### Limiting decoded attachments

Pass `maxDecodedBytes` and `maxEncodedLength` to `decodeBase64`, `decodeQuotedPrintable`, `decodeTransferEncoding` or either streaming factory. Use nonnegative safe integers, or `Infinity` to remove a limit. They default to 16 MiB decoded and 24 MiB encoded. `UNTRUSTED_BODY_OPTIONS` adds strict validation to the same limits. Adjust these limits to your application. `maxDecodedBytes` limits transfer-decoded output. `maxEncodedLength` limits the raw input length in UTF-16 code units for strings or bytes for byte arrays. It is cumulative across streaming writes. Exceeding either limit throws `DecodeLimitError` (a `RangeError`) with the configured `maximum` and a `limit` identifying which budget was exceeded. Quoted-printable decoding may temporarily buffer undecided whitespace, so the raw input limit also bounds that working memory.

```ts
import { decodeTransferEncoding, DecodeLimitError } from 'lettercoder';

let remaining = 1024;
for (const part of ['YQ==', 'YmM=']) {
  try {
    const bytes = decodeTransferEncoding(part, 'base64', {
      maxDecodedBytes: remaining,
      maxEncodedLength: 4096,
    });
    remaining -= bytes.byteLength;
  } catch (error) {
    if (!(error instanceof DecodeLimitError)) throw error;
    console.warn('Attachment exceeds remaining budget', error.maximum);
    break;
  }
}
```

The limit counts bytes after transfer decoding and before charset conversion, including when you request text. For example, `=FC` is one transfer-decoded byte in ISO-8859-1, and its text representation `ü` takes two bytes in UTF-8. Apply any final text-size policy separately. Identity transfers count the input length in bytes for byte arrays or UTF-16 code units for strings.

Each streaming decoder shares both limits across `write()` and `end()`, including the defaults, so pass a larger limit or `Infinity` to stream attachments over 16 MiB. Soft line breaks and discarded transport padding consume no decoded-byte budget. A limit error closes the stream. If input is both malformed and over budget, the first reported error may depend on chunk boundaries because a stream cannot inspect future chunks.

### Streaming bodies

Use `createBase64Decoder()` or `createQuotedPrintableDecoder()` to decode a body in chunks. Both expose the same `BodyDecoder` interface and accept strings and byte views, even in the same stream.

```ts
import { createQuotedPrintableDecoder } from 'lettercoder';

const decoder = createQuotedPrintableDecoder();
const chunks = [decoder.write('caf=C'), decoder.write('3=A9='), decoder.end()];
await new Blob(chunks).text(); // café (the final = is a soft line break)
```

For throughput, start with chunks of 4–64 KiB when the source lets you choose. Each write returns an independent byte array, so combining tiny writes reduces allocation overhead. Consume the bytes from each `write()` as they arrive. Always call `end()` once and consume its bytes too. It flushes pending quoted-printable content and checks final Base64 padding. A failure can occur after earlier bytes were emitted. Discard the result if any call fails. The decoder closes on completion or error.

Base64 keeps only partial bits and padding state between writes. Quoted-printable also buffers trailing spaces and tabs until it can distinguish transport padding from literal content. For text output, use one streaming `TextDecoder` across chunks because a character can span multiple writes.

### Base64 bodies (RFC 2045)

Both modes accept standard and URL-safe Base64 digits and ignore ASCII whitespace. Permissive decoding skips stray characters before assembling bytes. It accepts a missing padding suffix only when the unused bits are zero.

Both modes throw `SyntaxError` for nonzero unused bits, a single leftover digit, or non-whitespace input with no digits. For example, `YQ==` decodes to `a` and `YR==` is rejected. Strict mode also rejects partial or excess padding and data after padding. Permissive mode treats a run of `=` as the end of a segment and decodes any following digits as a new segment, so bodies concatenated from separately encoded parts decode in full: `YQ==Yg==` decodes to `ab`. Base64 MIME words always require the standard alphabet and canonical padding.

```ts
import { decodeBase64, decodeText } from 'lettercoder';

decodeBase64('SGVs bG8=', 'utf-8'); // Hello
const bytes = decodeBase64('w6k='); // Uint8Array [195, 169]
decodeText(bytes, 'x-unknown', { fallbackEncoding: 'utf-8' }); // é
```

### Encoding Quoted-Printable bodies (RFC 2045)

`encodeQuotedPrintable` encodes strings as UTF-8, preserving CRLF line breaks and escaping lone CR and LF bytes. Pass a `Uint8Array` for binary data or text in another charset. In byte input, even CRLF pairs are escaped. The result uses soft breaks to keep each line within 76 characters.

```ts
import { encodeQuotedPrintable } from 'lettercoder';

encodeQuotedPrintable('café = 1\r\n'); // 'caf=C3=A9 =3D 1\r\n'
encodeQuotedPrintable(Uint8Array.of(13, 10, 255)); // '=0D=0A=FF'
```

### Quoted-Printable: UTF-8 (RFC 2045)

String input represents raw bytes. Code units above 255 throw `RangeError`. Pass a `Uint8Array` when you already have the original message bytes. The charset argument controls how the decoded bytes are read as text.

Permissive text and byte output preserve hard line endings and standalone carriage returns. Strict mode requires CRLF line endings, uppercase hex escapes, and encoded lines of at most 76 characters before trailing transport padding. Spaces and tabs followed by content on the same line count toward the limit. The raw input budget includes all padding. A final `=` ends the last line, so permissive mode removes it as a soft line break, as most decoders do. Strict mode throws `SyntaxError` for it because the line has no CRLF. The decoder removes soft line breaks (`=\r\n`, or `=\n` in permissive mode) and trailing transport padding. Use `=20` and `=09` to encode significant spaces and tabs at the end of a line.

```ts
import { decodeQuotedPrintable } from 'lettercoder';

decodeQuotedPrintable('=F0=9F=91=8D', 'utf-8'); // 👍
```

### Quoted-Printable: Byte array (RFC 2045)

```ts
import { decodeQuotedPrintable } from 'lettercoder';

decodeQuotedPrintable('=DE=AD=BE=EF'); // Uint8Array(4) [ 222, 173, 190, 239 ]
```

## Integration tests

After `yarn install --frozen-lockfile`, run `yarn test:package` to check the npm tarball contents and compile and run TypeScript consumers in both ESM and CommonJS.

To test a Vite bundle in Chromium, Firefox, and WebKit, install the Playwright browsers once and run the browser suite.

```sh
yarn playwright install --only-shell chromium firefox webkit
yarn test:browser
```

Each suite packs the library and installs the tarball into a temporary project outside the repository. The unit suite (`yarn test --run`) does not require browsers.

## Benchmarks

Run `yarn bench` to rebuild and measure Base64, quoted-printable and MIME decoding on the local Node.js runtime. The suite includes wrapped Base64 at the 16 MiB preset limit, quoted-printable chunk sizes and repeated unsupported charset labels at and above cache capacity. The script reports median elapsed times, changes in ArrayBuffer memory, and retained heap after decoding subjects sliced from larger messages. Memory deltas vary with garbage collection and can be negative.

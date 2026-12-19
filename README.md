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

**lettercoder** is an isomorphic decoding library for e-mail related applications written in TypeScript.

The following RFCs are supported by lettercoder:

- [RFC 2045](https://tools.ietf.org/html/rfc2045.html) (Base64 and Quoted-Printable)
- [RFC 2047](https://tools.ietf.org/html/rfc2047.html) (MIME Words)

## Usage

### String with mixed MIME words and regular words (RFC 2047)

`decodeMimeWords` preserves whitespace in plain text and inside decoded words. It removes spaces, tabs, and folded whitespace only between adjacent words that both decode successfully.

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

```ts
import { decodeMimeWords } from 'lettercoder';

decodeMimeWords('=?x-unknown?Q?caf=C3=A9?=', { fallbackEncoding: 'utf-8' }); // café
```

A word declared as US-ASCII must contain only bytes from 0 to 127. MIME decoding preserves the original word on a violation. For body text, `decodeText` replaces each invalid ASCII byte with `�` by default and throws a `TypeError` with `{ fatal: true }`.

### Transfer encoding

`decodeBase64`, `decodeQuotedPrintable`, and `decodeTransferEncoding` accept a string or a `Uint8Array`, including Node.js buffers and subarray views. The two format-specific decoders return a fresh `Uint8Array<ArrayBuffer>` by default and text when you supply a charset.

```ts
import { base64DecodedLength, decodeTransferEncoding } from 'lettercoder';

const input = new TextEncoder().encode('SGVs bG8=');
base64DecodedLength(input); // 5
const bytes = decodeTransferEncoding(input, 'base64');
new TextDecoder().decode(bytes); // Hello
```

`decodeTransferEncoding` handles Base64 and quoted-printable labels case-insensitively. Missing, 7bit, 8bit, binary and unknown encodings return the original input unchanged, including the same byte view. Charset conversion is a separate step.

`base64DecodedLength` estimates output size without allocating the decoded body. It ignores ASCII whitespace and stops at padding. Use it only to size valid data.

### Streaming bodies

Use `createBase64Decoder()` or `createQuotedPrintableDecoder()` to decode a body in chunks. Both expose the same `BodyDecoder` interface and accept strings and byte views, even in the same stream.

```ts
import { createQuotedPrintableDecoder } from 'lettercoder';

const decoder = createQuotedPrintableDecoder();
const chunks = [decoder.write('caf=C'), decoder.write('3=A9='), decoder.end()];
await new Blob(chunks).text(); // café=
```

Consume the bytes from each `write()` as they arrive. Always call `end()` once and consume its bytes too. It flushes pending quoted-printable content and checks final Base64 padding. A failure can occur after earlier bytes were emitted. Discard the result if any call fails. The decoder closes on completion or error.

Base64 keeps only partial bits and padding state between writes. Quoted-printable also buffers trailing spaces and tabs until it can distinguish transport padding from literal content. For text output, use one streaming `TextDecoder` across chunks because a character can span multiple writes.

### Base64 bodies (RFC 2045)

Both strings and byte views accept standard and URL-safe Base64 digits and ignore ASCII whitespace. Invalid characters, missing or extra padding, data after padding, and nonzero unused bits throw `SyntaxError`. For example, `YQ==` decodes to `a` and `YR==` is rejected. MIME words accept only the standard alphabet and preserve invalid words verbatim.

```ts
import { decodeBase64, decodeText } from 'lettercoder';

decodeBase64('SGVs bG8=', 'utf-8'); // Hello
const bytes = decodeBase64('w6k='); // Uint8Array [195, 169]
decodeText(bytes, 'x-unknown', { fallbackEncoding: 'utf-8' }); // é
```

### Quoted-Printable: UTF-8 (RFC 2045)

String input represents raw bytes. Code units above 255 throw `RangeError`. Pass a `Uint8Array` when you already have the original message bytes. The charset argument controls how the decoded bytes are read as text.

Both text and byte output preserve hard line endings, standalone carriage returns, and a final literal `=`. The decoder removes soft line breaks (`=\r\n` or `=\n`) and trailing transport padding. Use `=20` and `=09` to encode significant spaces and tabs at the end of a line.

```ts
import { decodeQuotedPrintable } from 'lettercoder';

decodeQuotedPrintable('=F0=9F=91=8D', 'utf-8'); // 👍
```

### Quoted-Printable: Byte array (RFC 2045)

```ts
import { decodeQuotedPrintable } from 'lettercoder';

decodeQuotedPrintable('=DE=AD=BE=EF'); // Uint8Array(4) [ 222, 173, 190, 239 ]
```

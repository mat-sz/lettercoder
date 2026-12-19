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

### Base64 bodies (RFC 2045)

```ts
import { decodeBase64, decodeText } from 'lettercoder';

decodeBase64('SGVs bG8=', 'utf-8'); // Hello
const bytes = decodeBase64('w6k='); // Uint8Array [195, 169]
decodeText(bytes, 'x-unknown', { fallbackEncoding: 'utf-8' }); // é
```

### Quoted-Printable: UTF-8 (RFC 2045)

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

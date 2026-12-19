import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'vite';
import { installPackage } from './install.mjs';

test('browser bundle of the installed package', async t => {
  const { root } = installPackage(t);
  const entry = join(root, 'entry.js');
  writeFileSync(entry, "export * from 'lettercoder';");
  await build({
    root,
    configFile: false,
    logLevel: 'error',
    build: {
      lib: {
        entry,
        name: 'lettercoder',
        formats: ['iife'],
        fileName: () => 'bundle.js',
      },
    },
  });

  for (const engine of [chromium, firefox, webkit]) {
    await t.test(engine.name(), async t => {
      const browser = await engine.launch();
      t.after(() => browser.close());
      const page = await browser.newPage();
      await page.addScriptTag({ path: join(root, 'dist/bundle.js') });
      const result = await page.evaluate(async () => {
        const lib = window.lettercoder;
        const input = new TextEncoder().encode('!SGVs bG8=!!').subarray(1, -2);
        const qp = lib.createQuotedPrintableDecoder();
        const blob = new Blob([qp.write('caf=C'), qp.write('3=A9='), qp.end()]);
        for (const raw of ['SGVsbG8!', new TextEncoder().encode('SGVsbG8!')]) {
          if (lib.decodeBase64(raw, 'utf-8') !== 'Hello')
            throw new Error('Inconsistent Base64 recovery');
          try {
            lib.decodeBase64(raw, { maxDecodedBytes: 4 });
            throw new Error('Expected a decoded size error');
          } catch (error) {
            if (!(error instanceof lib.DecodeLimitError)) throw error;
          }
        }
        const unsafe = '=?utf-8?Q?=0D=0A?=';
        const newline = '=?utf-16?Q?=FE=FF=00=0A?=';
        try {
          lib.decodeMimeWords(unsafe, { maxMimeWords: 0 });
          throw new Error('Missing header budget check');
        } catch (error) {
          if (
            !(error instanceof lib.DecodeLimitError) ||
            error.limit !== 'maxMimeWords'
          )
            throw error;
        }
        const strict = { mode: 'strict' };
        try {
          lib.decodeMimeWord('=?iso-2022-jp?B?GyRCJCI=?=', strict);
          throw new Error('Missing ISO-2022-JP reset check');
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
        return {
          bounded: lib.decodeBase64('YWJj\r\nZA==', 'ascii', {
            ...strict,
            maxDecodedBytes: 4,
          }),
          padded: lib.decodeQuotedPrintable(
            'A'.repeat(75) + '= \t\r\nB',
            'ascii',
            strict
          ),
          japanese: lib.decodeMimeWord(
            '=?iso-2022-jp?B?GyRCJCIbKEI=?=',
            strict
          ),
          utf16: lib.decodeMimeWords(
            '=?utf-16?Q?=FE=FF=00A?= =?utf-16?Q?=FF=FEB=00?= =?utf-16?Q?=00C?='
          ),
          newlinePreserved: lib.decodeMimeWord(newline) === newline,
          urlSafe: [...lib.decodeBase64('-_8=', { mode: 'strict' })],
          dense:
            lib.decodeQuotedPrintable('=41'.repeat(25000), 'utf-8') ===
            'A'.repeat(25000),
          length: lib.base64DecodedLength(input),
          bytes: lib.decodeText(lib.decodeTransferEncoding(input, 'base64')),
          streamed: await blob.text(),
          recovered: lib.decodeBase64('SGVs!!!!bG8=', 'utf-8'),
          mime: lib.decodeMimeWords(
            '=?iso-8859-1?Q?caf=E9?=\r\n =?UTF-8?B?IQ==?='
          ),
          unsafePreserved:
            lib.isMimeWord(unsafe) && lib.decodeMimeWord(unsafe) === unsafe,
        };
      });
      assert.deepEqual(result, {
        bounded: 'abcd',
        padded: 'A'.repeat(75) + 'B',
        japanese: 'あ',
        utf16: 'ABC',
        newlinePreserved: true,
        urlSafe: [251, 255],
        dense: true,
        length: 5,
        bytes: 'Hello',
        streamed: 'café=',
        recovered: 'Hello',
        mime: 'café!',
        unsafePreserved: true,
      });
    });
  }
});

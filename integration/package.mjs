import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { installPackage } from './install.mjs';

test('installed npm package', async t => {
  const { root, files } = installPackage(t);
  await t.test('ships only the two builds and package metadata', () => {
    const expected = ['package.json', 'LICENSE', 'README.md'];
    const modules = readdirSync(new URL('../src/', import.meta.url))
      .filter(file => file.endsWith('.ts'))
      .map(file => file.slice(0, -3));
    for (const format of ['esm', 'cjs']) {
      const prefix = `lib/${format}/`;
      expected.push(prefix + 'package.json');
      for (const name of modules)
        expected.push(prefix + name + '.js', prefix + name + '.d.ts');
    }
    assert.deepEqual(files.sort(), expected.sort());
  });

  for (const [format, extension] of [
    ['esm', 'm'],
    ['cjs', 'c'],
  ]) {
    await t.test(`${format} consumer compiles and runs`, () => {
      const source = `consumer.${extension}ts`;
      copyFileSync(
        new URL('./consumer.ts', import.meta.url),
        join(root, source)
      );
      const options = { cwd: root, stdio: 'inherit' };
      execFileSync(
        'tsc',
        ['--strict', '--module', 'NodeNext', '--lib', 'ES2020,DOM', source],
        options
      );
      execFileSync(process.execPath, [`consumer.${extension}js`], options);
    });
  }

  await t.test(
    'errors match across builds and cross-realm byte views work',
    () => {
      writeFileSync(
        join(root, 'cross.mjs'),
        `import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { DecodeLimitError, DecodeSyntaxError, decodeBase64, decodeText } from 'lettercoder';
const require = createRequire(import.meta.url);
const cjs = require('lettercoder');
for (const bytes of [Buffer.from('YQ=='), runInNewContext('Uint8Array.of(89,81,61,61)')])
  assert.equal(decodeBase64(bytes, 'ascii'), 'a');
assert.equal(decodeText(runInNewContext('Uint8Array.of(65,66)'), 'utf-8', { fatal: true }), 'AB');
assert.equal(
  decodeText(
    runInNewContext('const v = new Uint8Array(new SharedArrayBuffer(2)); v.set([67,68]); v'),
    'utf-8',
    { fatal: true }
  ),
  'CD'
);
assert.throws(() => cjs.decodeBase64('YR=='),
  error => error instanceof DecodeSyntaxError && error.code === 'BASE64_PADDING' && error.offset === 2);
assert.throws(() => cjs.decodeBase64('YQ==', { maxDecodedBytes: 0 }),
  error => error instanceof DecodeLimitError && error.limit === 'maxDecodedBytes');
`
      );
      execFileSync(process.execPath, ['cross.mjs'], { cwd: root });
    }
  );
});

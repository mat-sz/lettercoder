import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { installPackage } from './install.mjs';

test('installed npm package', async t => {
  const { root, files } = installPackage(t);
  await t.test('ships only the two builds and package metadata', () => {
    const metadata = ['package.json', 'LICENSE', 'README.md'];
    for (const file of metadata) assert.ok(files.includes(file), file);
    for (const file of files) {
      if (!metadata.includes(file))
        assert.match(
          file,
          /^lib\/(esm|cjs)\/(package\.json|[\w-]+\.(js|d\.ts))$/
        );
    }
    for (const format of ['esm', 'cjs']) {
      for (const file of ['package.json', 'index.js', 'index.d.ts']) {
        const path = `lib/${format}/${file}`;
        assert.ok(files.includes(path), path);
      }
    }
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
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep consumers outside the repository so package self-resolution and
// workspace dependencies cannot mask missing files or broken exports.
export function installPackage(t) {
  const root = mkdtempSync(join(tmpdir(), 'lettercoder-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // The prepare script builds both formats just as it does for publication.
  const [tarball] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--json', '--silent', '--pack-destination', root],
      {
        encoding: 'utf8',
      }
    )
  );
  writeFileSync(join(root, 'package.json'), '{"private":true}');
  execFileSync(
    'npm',
    [
      'install',
      '--loglevel=error',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(root, tarball.filename),
    ],
    { cwd: root, stdio: 'inherit' }
  );

  return { root, files: tarball.files.map(file => file.path) };
}

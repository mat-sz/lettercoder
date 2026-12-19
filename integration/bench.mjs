import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  createQuotedPrintableDecoder,
  decodeBase64,
  decodeQuotedPrintable,
  decodeMimeWords,
  DecodeLimitError,
  UNTRUSTED_BODY_OPTIONS,
} from '../lib/esm/index.js';

const mib = 1024 * 1024;
function measure(label, run) {
  run();
  global.gc();
  const before = process.memoryUsage().arrayBuffers;
  const output = run();
  const allocated = process.memoryUsage().arrayBuffers - before;
  const times = Array.from({ length: 9 }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  console.log(label, {
    medianMs: +times[4].toFixed(3),
    outputLength: output.length,
    arrayBufferDelta: allocated,
  });
}

console.log(process.version, process.platform, process.arch);
for (const [label, chunk] of [
  ['standard', '+/8A'],
  ['url-safe', '-_8A'],
]) {
  const body = chunk.repeat(mib);
  measure('Base64 ' + label, () => decodeBase64(body));
}
{
  const attachment = Buffer.alloc(UNTRUSTED_BODY_OPTIONS.maxDecodedBytes, 97);
  const wrapped = attachment
    .toString('base64')
    .match(/.{1,76}/g)
    .join('\r\n');
  for (const [label, policy] of [
    ['strict', { mode: 'strict' }],
    ['untrusted', UNTRUSTED_BODY_OPTIONS],
  ]) {
    assert.deepEqual(decodeBase64(wrapped, policy), new Uint8Array(attachment));
    measure('Wrapped Base64 at 16 MiB, ' + label, () =>
      decodeBase64(wrapped, policy)
    );
  }
}
for (const chunk of ['=41', '=\r\n', 'abc']) {
  const body = chunk.repeat(Math.floor((4 * mib) / 3));
  measure('QP ' + JSON.stringify(chunk), () => decodeQuotedPrintable(body));
}
for (const length of [1, 32, 4096]) {
  const part = 'a'.repeat(length);
  measure('QP stream, bytes per write ' + length, () => {
    const decoder = createQuotedPrintableDecoder();
    let total = 0;
    for (let i = 0; i < mib / 4; i += length)
      total += decoder.write(part).length;
    return { length: total + decoder.end().length };
  });
}
// These headers exceed the default limits on purpose.
const unlimited = { maxHeaderLength: Infinity, maxMimeWords: Infinity };
for (const distinct of [127, 128, 256, 257]) {
  const repeated = Array.from(
    { length: 4096 },
    (_, i) => '=?x-' + (i % distinct) + '?Q?A?='
  ).join(' ');
  measure('Repeated unknown labels, distinct ' + distinct, () =>
    decodeMimeWords(repeated, unlimited)
  );
}
const header = Array.from(
  { length: 4096 },
  (_, i) => '=?x-' + i + '?Q?A?='
).join(' ');
measure('Unknown labels', () => decodeMimeWords(header, unlimited));
measure('Unknown labels, capped', () => {
  try {
    return decodeMimeWords(header, { ...unlimited, maxMimeWords: 128 });
  } catch (error) {
    if (!(error instanceof DecodeLimitError)) throw error;
    return '';
  }
});

// Keep only the subjects alive across GC. A sliced result can otherwise
// pin every source message. An extra regex match could mask retention.
function subject(index) {
  const message =
    '=?ascii?Q?hello?= longer plain suffix ' +
    index +
    '\r\n\r\n' +
    'X'.repeat(8 * mib);
  return decodeMimeWords(message.slice(0, message.indexOf('\r\n')));
}
global.gc();
const startHeap = process.memoryUsage().heapUsed;
const subjects = Array.from({ length: 8 }, (_, i) => subject(i));
global.gc();
console.log(
  'Retained heap for eight subjects from 64 MiB of mail',
  process.memoryUsage().heapUsed - startHeap
);
assert.equal(subjects[7], 'hello longer plain suffix 7');

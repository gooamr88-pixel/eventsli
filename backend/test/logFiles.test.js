const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { cell, line } = require('../utils/csv');
const { zip, crc32 } = require('../utils/zip');

/**
 * The file formats Admin › Logs hands out (2026-11-29): CSV that is safe to
 * open in Excel, and a ZIP any unzip tool reads.
 */

test('CSV: quotes, commas and newlines are escaped; formulas are neutralised', () => {
  assert.equal(cell('plain'), 'plain');
  assert.equal(cell('a,b'), '"a,b"');
  assert.equal(cell('say "hi"'), '"say ""hi"""');
  assert.equal(cell('two\nlines'), '"two\nlines"');
  assert.equal(cell(null), '');
  assert.equal(cell(undefined), '');
  assert.equal(cell(42), '42');
  assert.equal(cell({ a: 1 }), '"{""a"":1}"');
  for (const f of ['=SUM(A1)', '+1', '-1', '@cmd', '\tx']) assert.ok(cell(f).replace(/^"/, '').startsWith("'"), f);
  assert.equal(line(['a', 'b,c']), 'a,"b,c"\r\n');
});

test('CRC-32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xCBF43926);
});

/** Reads a ZIP the way an unzip tool does: from the central directory. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i += 1) {
    assert.equal(buf.readUInt32LE(p), 0x02014B50);
    const size = buf.readUInt32LE(p + 20);
    const crc = buf.readUInt32LE(p + 16);
    const nameLen = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const localName = buf.readUInt16LE(offset + 26);
    const data = zlib.inflateRawSync(buf.subarray(offset + 30 + localName, offset + 30 + localName + size));
    assert.equal(crc32(data), crc, name);
    out[name] = data.toString('utf8');
    p += 46 + nameLen;
  }
  return out;
}

test('ZIP: every file comes back byte for byte, names in UTF-8', () => {
  const big = 'x,y\r\n'.repeat(50_000);
  const buf = zip([
    { name: 'README.txt', data: 'hello' },
    { name: 'admin-audit.csv', data: big },
    { name: 'café.json', data: Buffer.from('[]') },
  ]);
  assert.equal(buf.subarray(0, 4).readUInt32LE(0), 0x04034B50);
  const files = unzip(buf);
  assert.deepEqual(Object.keys(files), ['README.txt', 'admin-audit.csv', 'café.json']);
  assert.equal(files['README.txt'], 'hello');
  assert.equal(files['admin-audit.csv'], big);
  assert.equal(files['café.json'], '[]');
  assert.ok(buf.length < big.length / 10, 'compressed');
});

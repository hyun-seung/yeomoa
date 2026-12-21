import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

if (!process.argv[2]) throw new Error('Temporary fixture directory required');
const output = pathToFileURL(process.argv[2] + '/');
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(name, data) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(name, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
function png(value = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from([0, value, 50, 100, 255]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function jpeg() {
  const segment = (marker, data) => {
    const header = Buffer.from([255, marker, 0, 0]);
    header.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([header, data]);
  };
  const table = (id) => Buffer.from([id, 1, ...Array(15).fill(0), 0]);
  return Buffer.concat([
    Buffer.from([255, 216]),
    segment(0xdb, Buffer.from([0, ...Array(64).fill(1)])),
    segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    segment(0xc4, Buffer.concat([table(0), table(0x10)])),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([0x3f, 255, 217]),
  ]);
}
function webp() {
  // A public nonpersonal one-pixel WebP bitstream, assembled into its RIFF container.
  const payload = Buffer.from('3001009d012a010001000ec0fe25a400037000000000', 'hex');
  const bytes = Buffer.alloc(20 + payload.length);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WEBPVP8 ', 8);
  bytes.writeUInt32LE(payload.length, 16);
  payload.copy(bytes, 20);
  return bytes;
}
function pdf() {
  let source = '%PDF-1.4\n';
  const offsets = [0];
  const content = 'BT /F1 12 Tf 20 100 Td (SYNTHETIC ONLY) Tj ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = Buffer.byteLength(source);
  source += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n')
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(source);
}
const examples = [
  ['pixel.png', 'image/png', png()],
  ['pixel.jpg', 'image/jpeg', jpeg()],
  ['pixel.webp', 'image/webp', webp()],
  ['예약 확인.pdf', 'application/pdf', pdf()],
];

mkdirSync(new URL('fixtures/', output), { recursive: true, mode: 0o700 });
for (const [name, mime, data] of examples)
  writeFileSync(new URL('fixtures/' + name, output), data, { mode: 0o600 });
const extra = new URL('extra-fixtures/', output);
mkdirSync(extra, { recursive: true, mode: 0o700 });
const pixel = png(),
  padding = Buffer.alloc(20000000 - pixel.length - 12, 65);
padding[1] = 0;
writeFileSync(
  new URL('near-limit.png', extra),
  Buffer.concat([pixel.subarray(0, -12), pngChunk('tEXt', padding), pixel.subarray(-12)]),
  { mode: 0o600 },
);
const hugeHeader = Buffer.alloc(13);
hugeHeader.writeUInt32BE(100000);
hugeHeader.writeUInt32BE(100000, 4);
hugeHeader[8] = 8;
hugeHeader[9] = 6;
writeFileSync(
  new URL('inflate-bound.png', extra),
  Buffer.concat([pixel.subarray(0, 8), pngChunk('IHDR', hugeHeader), pixel.subarray(33)]),
  { mode: 0o600 },
);
function canonical(value) {
  return Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, canonical(value[k])]),
        )
      : value;
}
const raws = [
  '{"z":null,"a":true,"n":-0}',
  '{"중복":1,"중복":2,"10":"십","2":"이","😀":"한글"}',
  '[null,1.25,1e+22,"\\ud800"]',
  '{"nested":{"b":2,"a":[3,null]}}',
];
writeFileSync(
  new URL('canonical-vectors.json', extra),
  JSON.stringify(
    raws.map((raw) => ({
      raw,
      method: 'POST',
      path: '/api/trips/synthetic/tasks',
      fingerprint: createHash('sha256')
        .update(JSON.stringify(['POST', '/api/trips/synthetic/tasks', canonical(JSON.parse(raw))]))
        .digest('hex'),
    })),
  ),
  { mode: 0o600 },
);
writeFileSync(
  new URL('zone-vectors.json', extra),
  JSON.stringify(['Asia/Seoul', 'UTC', 'Europe/London', 'America/New_York']),
  { mode: 0o600 },
);

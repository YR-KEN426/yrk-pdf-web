import { unzipSync } from 'fflate';
import { expect, test } from 'vitest';
import { ZipWriter } from '../src/pdf/zip';

test('packs files with Thai names and keeps names apart', async () => {
  const zip = new ZipWriter();
  const bytes = (value: number) => new Uint8Array([value, value]);
  zip.add({ name: 'ใบเสนอราคา-1.pdf', bytes: bytes(1) });
  zip.add({ name: 'a.pdf', bytes: bytes(2) });
  zip.add({ name: 'A.pdf', bytes: bytes(3) });
  const files = unzipSync(new Uint8Array(await zip.finish().arrayBuffer()));
  expect(Object.keys(files)).toEqual(['ใบเสนอราคา-1.pdf', 'a.pdf', 'A (2).pdf']);
  expect([...files['A (2).pdf']!]).toEqual([3, 3]);
});

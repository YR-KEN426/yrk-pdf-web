// Rebuilds the synthetic PDFs in this folder. Needs qpdf on PATH: node tests/fixtures/make.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

const path = name => fileURLToPath(new URL(name, import.meta.url));
const pdf = await PDFDocument.create();
const font = await pdf.embedFont(StandardFonts.Helvetica);
for (const [index, size] of [[1, [595, 842]], [2, [842, 595]], [3, [595, 842]]]) {
  pdf.addPage(size).drawText(`Sample page ${index}`, { x: 60, y: 400, size: 40, font });
}
writeFileSync(path('plain.pdf'), await pdf.save());

const encrypt = (name, user, owner, bits, ...options) => execFileSync('qpdf', [
  '--allow-weak-crypto', '--encrypt', `--user-password=${user}`, `--owner-password=${owner}`, `--bits=${bits}`, ...options, '--',
  path('plain.pdf'), path(name),
], { stdio: 'inherit' });
encrypt('rc4-128.pdf', 'user-test', 'owner-test', 128, '--use-aes=n');
encrypt('aes-128.pdf', 'user-test', 'owner-test', 128, '--use-aes=y');
encrypt('aes-256.pdf', 'user-test', 'owner-test', 256);
encrypt('owner-only.pdf', '', 'owner-test', 256);

writeFileSync(path('damaged.pdf'), Buffer.concat([readFileSync(path('plain.pdf')).subarray(0, 15), Buffer.from('synthetic damaged content')]));

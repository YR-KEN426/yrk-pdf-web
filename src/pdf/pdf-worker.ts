import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';

// pdf.js only writes a warning when it leaves out an image over the size limit, so tell the page (pdfjs.ts) from here. Its other warnings may quote the file and stay out of the console.
const listen = (...values: unknown[]): void => {
  if (values.some(value => String(value).includes('Image exceeded maximum allowed size'))) postMessage('yrk-oversized-image');
};
console.warn = listen;
console.log = listen;

import { describe, expect, it } from 'vitest';

import { filenameFor, safeFilename, sniffContentType } from './file-checks.js';

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));

export const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
export const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46);
export const PDF = ascii('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');

describe('sniffContentType', () => {
  it.each([
    ['a PNG', PNG, 'image/png'],
    ['a JPEG', JPEG, 'image/jpeg'],
    ['a PDF', PDF, 'application/pdf'],
  ])('recognizes %s by its leading bytes', (_label, content, type) => {
    expect(sniffContentType(content)).toBe(type);
  });

  it.each([
    ['HTML', ascii('<!doctype html><script>alert(1)</script>')],
    ['an SVG image', ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a Windows executable', ascii('MZ\x90\x00\x03')],
    ['a GIF', ascii('GIF89a')],
    ['a ZIP archive', bytes(0x50, 0x4b, 0x03, 0x04)],
    ['a truncated PNG signature', PNG.slice(0, 7)],
    ['"%PDF" without the dash', ascii('%PDF1.7')],
    ['an empty file', bytes()],
  ])('refuses %s', (_label, content) => {
    expect(sniffContentType(content)).toBeUndefined();
  });
});

describe('safeFilename', () => {
  it.each([
    ['keeps an ordinary name', 'forklift photo.jpg', 'forklift photo.jpg'],
    ['drops Unix directories', '../../etc/passwd', 'passwd'],
    ['drops Windows directories', 'C:\\Users\\x\\scan.pdf', 'scan.pdf'],
    ['removes control characters', 'report\u0000\u0007.pdf', 'report.pdf'],
    ['removes text-reversing controls', 'invoice\u202Efdp.exe', 'invoicefdp.exe'],
    ['removes a leading dot', '.htaccess', 'htaccess'],
    ['collapses whitespace', '  site \t plan .pdf ', 'site plan .pdf'],
    ['normalizes Unicode', 'Cafe\u0301.png', 'Caf\u00e9.png'],
  ])('%s', (_label, original, expected) => {
    expect(safeFilename(original)).toBe(expected);
  });

  it('shortens long names to 200 characters and keeps the extension', () => {
    const name = safeFilename(`${'a'.repeat(300)}.pdf`);
    expect(name).toHaveLength(200);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});

describe('filenameFor', () => {
  it('accepts an extension that matches the content, in any case', () => {
    expect(filenameFor('photo.PNG', 'image/png')).toBe('photo.PNG');
    expect(filenameFor('photo.jpeg', 'image/jpeg')).toBe('photo.jpeg');
    expect(filenameFor('photo.jpg', 'image/jpeg')).toBe('photo.jpg');
  });

  it('adds the canonical extension to a name without one', () => {
    expect(filenameFor('scan', 'application/pdf')).toBe('scan.pdf');
    expect(filenameFor('', 'image/jpeg')).toBe('attachment.jpg');
  });

  it.each([
    ['a PNG named .pdf', 'invoice.pdf', 'image/png'],
    ['a PDF named .png', 'photo.png', 'application/pdf'],
    ['a PNG named .html', 'page.html', 'image/png'],
    ['a double extension', 'photo.png.exe', 'image/png'],
  ] as const)('refuses %s', (_label, name, type) => {
    expect(filenameFor(name, type)).toBeUndefined();
  });
});

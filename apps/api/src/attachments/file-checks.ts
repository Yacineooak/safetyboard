/** 10 MiB, as the specification and the `attachments_size_range` check constraint say. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

/** File name extensions that match each type, the first one being the canonical one. */
export const EXTENSIONS: Readonly<Record<AttachmentType, readonly string[]>> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'application/pdf': ['.pdf'],
};

const SIGNATURES: readonly { readonly type: AttachmentType; readonly bytes: readonly number[] }[] =
  [
    // PNG: \x89 P N G \r \n \x1a \n
    { type: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    // JPEG: start of image marker, then any marker.
    { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
    // PDF: "%PDF-"
    { type: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  ];

/**
 * The type the file's content shows, from its leading bytes. The client's declared MIME type
 * and the file name are never trusted: a script renamed `photo.png` sniffs as nothing.
 */
export function sniffContentType(content: Uint8Array): AttachmentType | undefined {
  return SIGNATURES.find(({ bytes }) => bytes.every((byte, i) => content[i] === byte))?.type;
}

// Control characters (C0, DEL, C1), and the Unicode formatting controls that reorder text, so
// "exe.txt" can display as "txt.exe". Built from code points to keep the source plain ASCII.
const UNSAFE_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];
const UNSAFE = new RegExp(
  `[${UNSAFE_RANGES.map(([from, to]) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`).join('')}]`,
  'gu',
);

/**
 * A display name for the stored file: the last path segment of what the client sent, without
 * control or bidirectional characters, normalized, trimmed and at most 200 characters. It is
 * only ever shown and used as the download name; storage keys are random.
 */
export function safeFilename(original: string): string {
  const base = original.split(/[/\\]/).at(-1) ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(UNSAFE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  if (cleaned.length <= 200) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return `${cleaned.slice(0, 200 - extension.length)}${extension}`;
}

/**
 * The name to store for a file of `type`: the sanitized name, with the canonical extension
 * added when it has none. `undefined` when the name claims another type than the content
 * (`invoice.pdf` that is a PNG): a spoofed or mistaken extension is refused, not renamed.
 */
export function filenameFor(original: string, type: AttachmentType): string | undefined {
  const name = safeFilename(original);
  const canonical = EXTENSIONS[type][0] ?? '';
  if (name === '') return `attachment${canonical}`;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${name}${canonical}`;
  const extension = name.slice(dot).toLowerCase();
  return EXTENSIONS[type].includes(extension) ? name : undefined;
}

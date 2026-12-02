/**
 * Pulls the first picture out of a .docx file (a zip) without any library.
 * Google exports a document with its original images in `word/media/`.
 */

const END_OF_DIRECTORY_SIGNATURE = 0x06054b50;
const CENTRAL_ENTRY_SIGNATURE = 0x02014b50;
const CENTRAL_ENTRY_HEADER_BYTES = 46;
const LOCAL_HEADER_BYTES = 30;
const END_OF_DIRECTORY_MIN_BYTES = 22;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
const MEDIA_FOLDER = 'word/media/';

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
};

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function readEntries(view: DataView): ZipEntry[] {
  let end = view.byteLength - END_OF_DIRECTORY_MIN_BYTES;
  while (end >= 0 && view.getUint32(end, true) !== END_OF_DIRECTORY_SIGNATURE) end--;
  if (end < 0) return [];

  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();

  for (let i = 0; i < count && view.getUint32(cursor, true) === CENTRAL_ENTRY_SIGNATURE; i++) {
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    entries.push({
      name: decoder.decode(
        new Uint8Array(view.buffer, view.byteOffset + cursor + CENTRAL_ENTRY_HEADER_BYTES, nameLength)
      ),
      method: view.getUint16(cursor + 10, true),
      compressedSize: view.getUint32(cursor + 20, true),
      localHeaderOffset: view.getUint32(cursor + 42, true),
    });
    cursor += CENTRAL_ENTRY_HEADER_BYTES + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntryBytes(view: DataView, entry: ZipEntry): Promise<Uint8Array | undefined> {
  const header = entry.localHeaderOffset;
  const dataStart = header + LOCAL_HEADER_BYTES + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  const raw = new Uint8Array(view.buffer, view.byteOffset + dataStart, entry.compressedSize);

  if (entry.method === METHOD_STORED) return raw;
  if (entry.method !== METHOD_DEFLATE) return undefined;
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns the first image of the document (in file-name order), or `undefined` when there is none */
export async function extractFirstDocxImage(file: ArrayBuffer): Promise<Blob | undefined> {
  const view = new DataView(file);
  const image = readEntries(view)
    .filter(
      (entry) => entry.name.startsWith(MEDIA_FOLDER) && MIME_BY_EXTENSION[entry.name.split('.').pop()!.toLowerCase()]
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[0];
  if (!image) return undefined;

  const bytes = await readEntryBytes(view, image);
  if (!bytes) return undefined;
  return new Blob([bytes as BlobPart], { type: MIME_BY_EXTENSION[image.name.split('.').pop()!.toLowerCase()]! });
}

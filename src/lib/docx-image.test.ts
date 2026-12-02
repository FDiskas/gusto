import { describe, expect, test } from 'bun:test';
import { extractFirstDocxImage } from '@/lib/docx-image';

interface Entry {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Builds a minimal zip: local headers, central directory, end record (sizes only, no checksums) */
async function buildZip(entries: Entry[]): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const { name, data, deflate } of entries) {
    const nameBytes = encoder.encode(name);
    const body = deflate ? await deflateRaw(data) : data;
    const method = deflate ? 8 : 0;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, method, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, body);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(10, method, true);
    entry.setUint32(20, body.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);

    offset += 30 + nameBytes.length + body.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[]).arrayBuffer();
}

const bytes = (...values: number[]) => new Uint8Array(values);
const readBytes = async (blob: Blob | undefined) => [...new Uint8Array((await blob?.arrayBuffer()) ?? [])];

describe('extractFirstDocxImage', () => {
  test('reads a stored image', async () => {
    const zip = await buildZip([{ name: 'word/media/image1.jpeg', data: bytes(1, 2, 3) }]);
    const image = await extractFirstDocxImage(zip);
    expect([image?.type, await readBytes(image)]).toEqual(['image/jpeg', [1, 2, 3]]);
  });

  test('reads a deflated image', async () => {
    const data = new Uint8Array(500).fill(7);
    const zip = await buildZip([{ name: 'word/media/image1.png', data, deflate: true }]);
    const image = await extractFirstDocxImage(zip);
    expect([image?.type, (await readBytes(image)).length]).toEqual(['image/png', 500]);
  });

  test('takes the first image in number order, not the alphabetical one', async () => {
    const zip = await buildZip([
      { name: 'word/media/image10.jpeg', data: bytes(10) },
      { name: 'word/media/image2.jpeg', data: bytes(2) },
    ]);
    expect(await readBytes(await extractFirstDocxImage(zip))).toEqual([2]);
  });

  test('ignores files outside the media folder', async () => {
    const zip = await buildZip([{ name: 'word/document.xml', data: bytes(1) }]);
    expect(await extractFirstDocxImage(zip)).toBeUndefined();
  });

  test('gives nothing for a file that is not a zip', async () => {
    expect(await extractFirstDocxImage(new ArrayBuffer(40))).toBeUndefined();
  });
});

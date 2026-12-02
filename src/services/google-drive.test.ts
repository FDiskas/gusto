import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { describeError } from '@/lib/error';
import { GoogleDriveDocsService } from '@/services/google-drive';
import type { RecipeDraft } from '@/domain/types';

const draft: RecipeDraft = {
  title: 'Kepti kiausiniai',
  prepTime: 25,
  tags: ['dinner'],
  imageUrl: 'https://example.com/a.jpg',
  ingredients: ['kiausiniai'],
  steps: ['kepti'],
  saved: false,
};

interface Call {
  method: string;
  url: string;
  body?: unknown;
}

const realFetch = globalThis.fetch;
let calls: Call[];

/** Answers Drive/Docs calls from a table of `METHOD url-part` -> response, anything else succeeds */
function mockGoogle(
  failures: Record<string, { status: number; body: unknown }>,
  docJson: unknown = { body: { content: [] } }
) {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body });
    const failure = Object.entries(failures).find(
      ([key]) => key === `${method} ${url.split('?')[0]!.split('/').slice(-1)[0]}`
    );
    if (failure) return new Response(JSON.stringify(failure[1].body), { status: failure[1].status });
    if (url.includes('/files?q=')) return Response.json({ files: [{ id: 'folder-1' }] });
    if (url.includes('/documents/') && method === 'GET') return Response.json(docJson);
    return Response.json({ id: 'doc-1', name: draft.title });
  }) as typeof fetch;
}

beforeEach(() => mockGoogle({}));
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('createRecipe', () => {
  test('throws the readable Google error message, not raw JSON', async () => {
    mockGoogle({ 'POST doc-1:batchUpdate': { status: 400, body: { error: { message: 'Invalid range' } } } });
    const service = new GoogleDriveDocsService('token');
    const error = await service.createRecipe(draft).catch((e) => e);
    expect(describeError(error)).toBe('Google API (400): Invalid range');
  });

  test('trashes the half-made document when writing its body fails', async () => {
    mockGoogle({ 'POST doc-1:batchUpdate': { status: 400, body: { error: { message: 'Invalid range' } } } });
    const service = new GoogleDriveDocsService('token');
    await service.createRecipe(draft).catch(() => undefined);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/files/doc-1'))).toBe(true);
  });

  test('does not trash anything when saving works', async () => {
    const service = new GoogleDriveDocsService('token');
    await service.createRecipe(draft);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  test('keeps the recipe and reports the reason when the photo cannot be inserted', async () => {
    mockGoogle({ 'POST permissions': { status: 403, body: { error: { message: 'Sharing is blocked' } } } });
    const service = new GoogleDriveDocsService('token');
    const reasons: string[] = [];
    service.onPhotoInsertFailed = (reason) => reasons.push(reason);

    const saved = await service.createRecipe({ ...draft, photo: new Blob(['x'], { type: 'image/jpeg' }) });

    expect([saved.id, reasons]).toEqual(['doc-1', ['Google API (403): Sharing is blocked']]);
  });
});

const isPhotoFileDeletion = (c: Call) =>
  c.method === 'DELETE' && c.url.includes('/files/') && !c.url.includes('/permissions/');
const jpeg = () => new Blob(['x'], { type: 'image/jpeg' });

describe('photo storage', () => {
  test('deletes the temporary Drive file once the photo is inside the document', async () => {
    const saved = await new GoogleDriveDocsService('token').createRecipe({ ...draft, photo: jpeg() });
    expect([calls.filter(isPhotoFileDeletion).length, saved.photoInDoc]).toEqual([1, true]);
  });

  test('deletes the temporary Drive file even when Google refuses the photo', async () => {
    mockGoogle({ 'POST permissions': { status: 403, body: { error: { message: 'Sharing is blocked' } } } });
    await new GoogleDriveDocsService('token').createRecipe({ ...draft, photo: jpeg() });
    expect(calls.filter(isPhotoFileDeletion).length).toBe(1);
  });

  test('uploads nothing when the recipe has no photo', async () => {
    await new GoogleDriveDocsService('token').createRecipe(draft);
    expect(calls.some((c) => c.url.includes('/upload/'))).toBe(false);
  });

  const docWithPhoto = {
    body: {
      content: [
        { sectionBreak: {}, endIndex: 1 },
        { endIndex: 3, paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: 'img-1' } }] } },
        { endIndex: 10, paragraph: { elements: [{ textRun: { content: 'Title\n' } }] } },
      ],
    },
    inlineObjects: {
      'img-1': {
        inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri: 'https://lh.example/img' } } },
      },
    },
  };

  function sentRequests(): any[] {
    return calls.flatMap((c) => (typeof c.body === 'string' ? (JSON.parse(c.body).requests ?? []) : []));
  }

  test('keeps the photo in the document when only the text is edited', async () => {
    mockGoogle({}, docWithPhoto);
    const recipe = { ...draft, id: 'doc-1', docUrl: '', updatedAt: '', photoInDoc: true };
    await new GoogleDriveDocsService('token').updateRecipe(recipe);
    const range = sentRequests().find((r) => r.deleteContentRange)?.deleteContentRange.range;
    expect(range).toEqual({ startIndex: 3, endIndex: 9 });
  });

  test('removes the photo with the text when the photo was dropped in the editor', async () => {
    mockGoogle({}, docWithPhoto);
    const recipe = { ...draft, id: 'doc-1', docUrl: '', updatedAt: '', photoInDoc: false };
    await new GoogleDriveDocsService('token').updateRecipe(recipe);
    const range = sentRequests().find((r) => r.deleteContentRange)?.deleteContentRange.range;
    expect(range).toEqual({ startIndex: 1, endIndex: 9 });
  });

  test('shows the photo from the document export as the recipe image', async () => {
    mockGoogle({}, docWithPhoto);
    const [recipe] = await new GoogleDriveDocsService('token').listRecipes();
    expect(recipe?.photoInDoc).toBe(true);
    expect(calls.some((c) => c.url.includes('/export?mimeType='))).toBe(true);
  });

  test('does not export a document that has no photo', async () => {
    await new GoogleDriveDocsService('token').listRecipes();
    expect(calls.some((c) => c.url.includes('/export'))).toBe(false);
  });
});

describe('listRecipes', () => {
  test('fills defaults for a document without metadata', async () => {
    const [recipe] = await new GoogleDriveDocsService('token').listRecipes();
    expect(recipe).toMatchObject({
      id: 'folder-1',
      prepTime: 25,
      tags: ['dinner'],
      saved: false,
      docUrl: 'https://docs.google.com/document/d/folder-1/edit',
    });
  });

  test('still lists a recipe whose document cannot be read, without ingredients and steps', async () => {
    mockGoogle({ 'GET folder-1': { status: 403, body: { error: { message: 'Restricted' } } } });
    const [recipe] = await new GoogleDriveDocsService('token').listRecipes();
    expect([recipe?.ingredients, recipe?.steps]).toEqual([[], []]);
  });
});

describe('describeError', () => {
  test('reads the message of an Error', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });

  test('returns an empty text for unknown values', () => {
    expect(describeError(undefined)).toBe('');
  });
});

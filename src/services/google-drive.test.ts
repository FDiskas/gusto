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

describe('shared family folders', () => {
  const folder = (id: string, extra: object) => ({ id, ...extra });
  const doc = (id: string, extra: object = {}) => ({ id, name: id, owners: [{ displayName: 'Gintarė' }], ...extra });

  /** Answers folder and recipe searches from fixed lists, and creates a folder with id `own-new` */
  function mockDrive(folders: object[], docs: object[], permissionsStatus = 200) {
    calls = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body });
      if (url.includes('/files?q=') && url.includes("mimeType='application/vnd.google-apps.folder'"))
        return Response.json({ files: folders });
      if (url.includes('/files?q=')) return Response.json({ files: docs });
      if (url.includes('/permissions') && method === 'GET')
        return permissionsStatus === 200
          ? Response.json({ permissions: [] })
          : new Response(JSON.stringify({ error: { message: 'No access' } }), { status: permissionsStatus });
      if (url.endsWith('/drive/v3/files') && method === 'POST') return Response.json({ id: 'own-new' });
      if (url.includes('/documents/')) return Response.json({ body: { content: [] } });
      return Response.json({});
    }) as typeof fetch;
  }

  const createdFolders = () =>
    calls.filter((c) => c.method === 'POST' && c.url.endsWith('/drive/v3/files') && String(c.body).includes('folder'));

  test('lists recipes of the own and the shared folder together, with their authors', async () => {
    mockDrive(
      [folder('mine', { ownedByMe: true }), folder('theirs', { ownedByMe: false })],
      [doc('a'), doc('b', { owners: [{ displayName: 'Vytenis' }] })]
    );
    const recipes = await new GoogleDriveDocsService('token').listRecipes();
    const search = calls.find((c) => c.url.includes('application/vnd.google-apps.document'))!.url;
    expect(search).toContain("'mine' in parents or 'theirs' in parents");
    expect(recipes.map((r) => r.authorName)).toEqual(['Gintarė', 'Vytenis']);
  });

  test('marks a recipe that Google does not let the user edit as read-only', async () => {
    mockDrive(
      [folder('theirs', { ownedByMe: false, capabilities: { canAddChildren: false } })],
      [doc('a', { capabilities: { canEdit: false } }), doc('b', { capabilities: { canEdit: true } })]
    );
    const recipes = await new GoogleDriveDocsService('token').listRecipes();
    expect(recipes.map((r) => r.readOnly)).toEqual([true, false]);
  });

  test('gives a view-only person a folder of their own, next to the shared one', async () => {
    mockDrive([folder('theirs', { ownedByMe: false, capabilities: { canAddChildren: false } })], []);
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    expect([createdFolders().length, service.folderId]).toEqual([1, 'own-new']);
    const search = calls.find((c) => c.url.includes('application/vnd.google-apps.document'))!.url;
    expect(search).toContain("'theirs' in parents or 'own-new' in parents");
  });

  test('saves new recipes to a shared folder the person may add to when they own none', async () => {
    mockDrive([folder('theirs', { ownedByMe: false, capabilities: { canAddChildren: true } })], []);
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    expect([createdFolders().length, service.folderId]).toEqual([0, 'theirs']);
  });

  test('creates a missing folder only once when recipes and members load together', async () => {
    mockDrive([], []);
    const service = new GoogleDriveDocsService('token');
    await Promise.all([service.listRecipes(), service.listCollaborators()]);
    expect(createdFolders().length).toBe(1);
  });

  test('still loads the recipes when Google hides the members of the folder', async () => {
    mockDrive([folder('theirs', { ownedByMe: false, capabilities: { canAddChildren: false } })], [doc('a')], 403);
    const service = new GoogleDriveDocsService('token');
    const [recipes, members] = await Promise.all([service.listRecipes(), service.listCollaborators()]);
    expect([recipes.length, members]).toEqual([1, []]);
  });

  test('tells who shares a folder and what the user may do in it', async () => {
    mockDrive(
      [
        folder('mine', { ownedByMe: true }),
        folder('a', {
          ownedByMe: false,
          owners: [{ displayName: 'Gintarė', emailAddress: 'g@example.com' }],
          capabilities: { canAddChildren: false },
        }),
        folder('b', {
          ownedByMe: false,
          owners: [{ emailAddress: 'j@example.com' }],
          capabilities: { canAddChildren: true },
        }),
      ],
      []
    );
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    expect(service.sharedFolders).toEqual([
      { id: 'a', ownerName: 'Gintarė', ownerEmail: 'g@example.com', role: 'reader', hidden: false },
      { id: 'b', ownerName: 'j@example.com', ownerEmail: 'j@example.com', role: 'writer', hidden: false },
    ]);
  });

  test('leaves a shared folder by removing the own access to it', async () => {
    mockDrive([folder('theirs', { ownedByMe: false })], []);
    const base = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/about')
        ? Response.json({ user: { permissionId: 'me-1' } })
        : base(input, init)) as typeof fetch;
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    await service.leaveSharedFolder('theirs');
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/files/theirs/permissions/me-1'))).toBe(true);
  });

  test('finds its own permission by e-mail when Google does not know the account ID there', async () => {
    mockDrive([folder('theirs', { ownedByMe: false })], []);
    const base = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      if (url.includes('/about'))
        return Response.json({ user: { permissionId: 'acct-1', emailAddress: 'Me@Example.com' } });
      if (url.includes('/files/theirs/permissions?'))
        return Response.json({ permissions: [{ id: 'perm-9', type: 'user', emailAddress: 'me@example.com' }] });
      if (url.endsWith('/permissions/acct-1')) return new Response('{}', { status: 404 });
      return base(input, init);
    }) as typeof fetch;
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    await service.leaveSharedFolder('theirs');
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/permissions/perm-9'))).toBe(true);
  });

  test('reports the failure when Google refuses every way of leaving', async () => {
    mockDrive([folder('theirs', { ownedByMe: false })], []);
    const base = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/about')) return Response.json({ user: { permissionId: 'acct-1' } });
      if (init?.method === 'DELETE') return new Response('{}', { status: 404 });
      return base(input, init);
    }) as typeof fetch;
    const service = new GoogleDriveDocsService('token');
    await service.listRecipes();
    await expect(service.leaveSharedFolder('theirs')).rejects.toThrow('404');
  });

  test('a hidden shared folder is left out of the recipes but stays in the list to be shown again', async () => {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    try {
      mockDrive(
        [
          folder('mine', { ownedByMe: true }),
          folder('theirs', { ownedByMe: false, capabilities: { canAddChildren: false } }),
        ],
        []
      );
      const service = new GoogleDriveDocsService('token');
      service.setSharedFolderHidden('theirs', true);
      await service.listRecipes();
      const search = calls.find((c) => c.url.includes('application/vnd.google-apps.document'))!.url;
      expect(search).not.toContain('theirs');
      expect(service.sharedFolders.map((f) => [f.id, f.hidden])).toEqual([['theirs', true]]);

      service.setSharedFolderHidden('theirs', false);
      await service.listRecipes();
      expect(service.sharedFolders[0]?.hidden).toBe(false);
    } finally {
      delete (globalThis as any).localStorage;
    }
  });

  test('a heart on a read-only recipe is not sent to Google', async () => {
    mockDrive([], []);
    const recipe = { ...draft, id: 'a', docUrl: '', updatedAt: '', readOnly: true };
    const toggled = await new GoogleDriveDocsService('token').toggleSaved(recipe);
    expect([toggled.saved, calls.some((c) => c.method === 'PATCH')]).toEqual([true, false]);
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

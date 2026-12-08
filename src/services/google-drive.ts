import { CURATED_IMAGES, FOLDER_NAME } from '@/domain/constants';
import {
  buildPhotoInsertRequest,
  buildRecipeDocRequests,
  buildRecipeDocRequestsWithPhotoSlot,
  findDocTopPhoto,
  parseGoogleDocBody,
  type DocRequest,
  type GoogleDocJson,
} from '@/services/doc-format';
import { nameFromEmail } from '@/lib/email';
import { extractFirstDocxImage } from '@/lib/docx-image';
import { describeError } from '@/lib/error';
import { loadHiddenFolders, setFolderHidden } from '@/lib/hidden-folders';
import { isLocallySaved, setLocallySaved } from '@/lib/local-saved';
import type { TagId, Recipe, RecipeInput, RecipeDraft, Collaborator, SharedFolder } from '@/domain/types';

/**
 * Google Drive & Google Docs API client (runs entirely in the browser).
 *
 * Each recipe is stored as an individual Google Doc inside a `Gusto Family Recipes`
 * folder on Google Drive. Every such folder the user can open (their own and the ones
 * family members shared with them, even as view-only) is listed together.
 *
 * - The photo lives only inside the Google Doc. It is uploaded to Drive for a moment
 *   (Docs can only import images from a URL) and deleted right after the insert.
 * - Metadata (prepTime, tags, imageUrl, saved) is stored in Drive `appProperties`
 *   for fast listing without opening every document.
 * - Full recipe content (Ingredients & Steps) is formatted as a clean, readable
 *   Google Doc so family members can also open & edit it directly in Google Docs!
 */

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DOCS_API = 'https://docs.googleapis.com/v1';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
/** Default Google Docs text width (US Letter 612pt minus 2 x 72pt margins) */
const FALLBACK_DOC_TEXT_WIDTH_PT = 468;

const DOC_CONTENT_START_INDEX = 1;
const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PHOTO_CACHE_NAME = 'gusto-doc-photos';
const PHOTO_CACHE_PATH = 'doc-photo';
const DEFAULT_PREP_TIME_MINUTES = 25;
const DEFAULT_TAG: TagId = 'dinner';

interface DriveFile {
  id: string;
  name?: string;
  modifiedTime?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
  owners?: { displayName?: string; emailAddress?: string }[];
  ownedByMe?: boolean;
  capabilities?: { canEdit?: boolean; canAddChildren?: boolean; canShare?: boolean };
}

interface DrivePermission {
  id: string;
  type?: string;
  role?: string;
  emailAddress?: string;
  displayName?: string;
}

interface DocLayoutJson {
  documentStyle?: {
    pageSize?: { width?: { magnitude?: number } };
    marginLeft?: { magnitude?: number };
    marginRight?: { magnitude?: number };
  };
}

const fallbackDocUrl = (docId: string) => `https://docs.google.com/document/d/${docId}/edit`;

function toCollaboratorRole(role: string | undefined): Collaborator['role'] {
  if (role === 'owner' || role === 'writer') return role;
  return 'reader';
}

/** Google wraps errors as `{ error: { message } }`; anything else is shown as it came */
function readApiErrorMessage(body: string): string {
  try {
    return JSON.parse(body)?.error?.message ?? body;
  } catch {
    return body;
  }
}

export class GoogleDriveDocsService {
  private token: string;
  /** The folder new recipes go to and whose sharing is managed in the app */
  public folderId: string | null = null;
  /** False when the user may not invite people to `folderId` (a view-only or no-share folder of someone else) */
  public canShare = true;
  /** Every family folder the user can open, own and shared */
  private folderIds: string[] = [];
  /** The family folders of other people, with the user's rights in each */
  public sharedFolders: SharedFolder[] = [];
  private foldersLoading: Promise<void> | null = null;
  /** Called when the recipe was saved but its photo could not be put into the Google Doc */
  public onPhotoInsertFailed: (reason: string) => void = () => undefined;

  constructor(accessToken: string) {
    this.token = accessToken;
  }

  /** Calls the Google API and parses the JSON answer. Empty answers (HTTP 204) must be requested as `void`. */
  private async request<T>(url: string, options: RequestInit = {}): Promise<T> {
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`Google API (${res.status}): ${readApiErrorMessage(await res.text())}`);
    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  }

  /**
   * Finds the family folders. New recipes go to the user's own folder, else to a shared folder
   * they may add to; someone who can only read gets a folder of their own.
   * Concurrent callers share one lookup, otherwise a first sign-in could create two folders.
   */
  private loadFamilyFolders(): Promise<void> {
    this.foldersLoading ??= this.discoverFamilyFolders().finally(() => {
      this.foldersLoading = null;
    });
    return this.foldersLoading;
  }

  private async discoverFamilyFolders(): Promise<void> {
    const query = encodeURIComponent(
      `mimeType='application/vnd.google-apps.folder' and name='${FOLDER_NAME}' and trashed=false`
    );
    const fields = encodeURIComponent(
      'files(id,ownedByMe,owners(displayName,emailAddress),capabilities(canAddChildren,canShare))'
    );
    const data = await this.request<{ files?: DriveFile[] }>(`${DRIVE_API}/files?q=${query}&fields=${fields}`);
    const allFolders = data.files ?? [];
    const hiddenIds = loadHiddenFolders();
    const isHidden = (folder: DriveFile) => !folder.ownedByMe && hiddenIds.has(folder.id);
    const folders = allFolders.filter((folder) => !isHidden(folder));
    this.sharedFolders = allFolders
      .filter((folder) => !folder.ownedByMe)
      .map((folder) => ({
        hidden: isHidden(folder),
        id: folder.id,
        ownerName: folder.owners?.[0]?.displayName ?? folder.owners?.[0]?.emailAddress ?? '',
        ownerEmail: folder.owners?.[0]?.emailAddress ?? '',
        role: folder.capabilities?.canAddChildren === false ? 'reader' : 'writer',
      }));
    const writable = (folder: DriveFile) => folder.capabilities?.canAddChildren !== false;
    const target = folders.find((folder) => folder.ownedByMe) ?? folders.find(writable);

    if (target) {
      this.folderId = target.id;
      this.canShare = target.ownedByMe === true || target.capabilities?.canShare !== false;
      this.folderIds = folders.map((folder) => folder.id);
      return;
    }

    const created = await this.request<DriveFile>(`${DRIVE_API}/files`, {
      method: 'POST',
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    this.folderId = created.id;
    this.canShare = true;
    this.folderIds = [...folders.map((folder) => folder.id), created.id];
  }

  /** The folder new recipes are saved to (created when the user has none yet) */
  async ensureFamilyFolder(): Promise<string> {
    if (!this.folderId) await this.loadFamilyFolders();
    return this.folderId!;
  }

  /** Uploads a photo into the family folder and returns its Drive file ID. Only a temporary hand-over to Docs. */
  private async uploadPhoto(photo: Blob, title: string): Promise<string> {
    const folderId = await this.ensureFamilyFolder();
    const boundary = `gusto-${Date.now()}`;
    const metadata = { name: `${title} (photo).jpg`, parents: [folderId], mimeType: 'image/jpeg' };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
      photo,
      `\r\n--${boundary}--`,
    ]);
    const file = await this.request<DriveFile>(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return file.id;
  }

  /** Width of the printable area of the document, so the photo spans the full text width */
  private async getDocTextWidthPt(docId: string): Promise<number> {
    const doc = await this.request<DocLayoutJson>(`${DOCS_API}/documents/${docId}?fields=documentStyle`);
    const style = doc?.documentStyle;
    const pageWidth = style?.pageSize?.width?.magnitude;
    if (!pageWidth) return FALLBACK_DOC_TEXT_WIDTH_PT;
    const left = style?.marginLeft?.magnitude ?? 0;
    const right = style?.marginRight?.magnitude ?? 0;
    return pageWidth - left - right;
  }

  /**
   * Docs API can only insert images from a publicly reachable URL, so the photo
   * is shared via link just for the insert and the permission is removed afterwards.
   * Google copies the image into the document, so it keeps showing after revoking.
   */
  private async withTemporaryPublicLink<T>(fileId: string, action: (url: string) => Promise<T>): Promise<T> {
    const permission = await this.request<DrivePermission>(`${DRIVE_API}/files/${fileId}/permissions?fields=id`, {
      method: 'POST',
      body: JSON.stringify({ type: 'anyone', role: 'reader' }),
    });
    try {
      return await action(`https://drive.google.com/uc?export=view&id=${fileId}`);
    } finally {
      await this.request<void>(`${DRIVE_API}/files/${fileId}/permissions/${permission.id}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
  }

  private batchUpdate(docId: string, requests: DocRequest[]) {
    return this.request<unknown>(`${DOCS_API}/documents/${docId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
  }

  /**
   * Request that empties the document, so a rewritten recipe does not pile up on the old text.
   * With `keepFrom` the photo at the top stays and only the text below it is removed.
   */
  private buildClearRequests(currentDoc: GoogleDocJson, keepFrom: number | undefined): DocRequest[] {
    const content = currentDoc?.body?.content ?? [];
    const endIndex = content[content.length - 1]?.endIndex || 1;
    const startIndex = keepFrom ?? DOC_CONTENT_START_INDEX;
    if (endIndex - 1 <= startIndex) return [];
    return [{ deleteContentRange: { range: { startIndex, endIndex: endIndex - 1 } } }];
  }

  private deleteFile(fileId: string): Promise<void> {
    return this.request<void>(`${DRIVE_API}/files/${fileId}`, { method: 'DELETE' });
  }

  /**
   * Puts the photo at the top of the document. The Drive copy is deleted for good afterwards,
   * so the Google Doc stays the only place that holds the picture.
   * The photo is a nice extra: if Google refuses it, the recipe stays saved and the user is told why.
   */
  private async insertPhotoIntoDoc(docId: string, photo: Blob, title: string): Promise<void> {
    let photoFileId: string | undefined;
    try {
      photoFileId = await this.uploadPhoto(photo, title);
      const widthPt = await this.getDocTextWidthPt(docId);
      await this.withTemporaryPublicLink(photoFileId, (uri) =>
        this.batchUpdate(docId, [buildPhotoInsertRequest({ uri, widthPt })])
      );
    } catch (error) {
      this.onPhotoInsertFailed(describeError(error));
    } finally {
      if (photoFileId) await this.deleteFile(photoFileId).catch(() => undefined);
    }
  }

  /**
   * Writes the styled recipe text, then the top photo (if any) into the document body.
   * A photo already in the document is kept when `keepPhoto` is set and no new `photo` is given.
   */
  private async writeDocBody(
    docId: string,
    recipe: RecipeInput,
    options: { photo?: Blob; keepPhoto?: boolean; clearFirst: boolean }
  ): Promise<void> {
    const { photo, keepPhoto, clearFirst } = options;
    const currentDoc = clearFirst ? await this.request<GoogleDocJson>(`${DOCS_API}/documents/${docId}`) : undefined;
    const keptPhoto = !photo && keepPhoto && currentDoc ? findDocTopPhoto(currentDoc) : undefined;
    const lastIndex = currentDoc?.body?.content?.at(-1)?.endIndex ?? 0;
    // A photo that is the very last paragraph leaves no room for text below it
    const keepFrom = keptPhoto && keptPhoto.endIndex < lastIndex ? keptPhoto.endIndex : undefined;

    const clearRequests = currentDoc ? this.buildClearRequests(currentDoc, keepFrom) : [];
    const bodyRequests = photo ? buildRecipeDocRequestsWithPhotoSlot(recipe) : buildRecipeDocRequests(recipe, keepFrom);
    await this.batchUpdate(docId, [...clearRequests, ...bodyRequests]);
    if (photo) await this.insertPhotoIntoDoc(docId, photo, recipe.title);
  }

  /** Lists the Google Docs of every family folder the user can open and hydrates their content */
  async listRecipes(): Promise<Recipe[]> {
    // Looked up again on every sync, so a folder shared after sign-in shows up
    await this.loadFamilyFolders();
    const inFolders = this.folderIds.map((id) => `'${id}' in parents`).join(' or ');
    const query = encodeURIComponent(
      `(${inFolders}) and mimeType='application/vnd.google-apps.document' and trashed=false`
    );
    const fields = encodeURIComponent(
      'files(id,name,modifiedTime,webViewLink,appProperties,owners(displayName),capabilities(canEdit))'
    );
    const data = await this.request<{ files?: DriveFile[] }>(
      `${DRIVE_API}/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc`
    );

    return Promise.all((data.files ?? []).map((file) => this.hydrateRecipe(file)));
  }

  private async hydrateRecipe(file: DriveFile): Promise<Recipe> {
    const props = file.appProperties ?? {};
    const readOnly = file.capabilities?.canEdit === false;
    const { ingredients, steps, hasPhoto } = await this.readDocContent(file.id);
    const photoUrl = hasPhoto ? await this.loadDocPhoto(file.id, file.modifiedTime) : undefined;

    return {
      id: file.id,
      title: file.name ?? '',
      prepTime: Number(props.prepTime) || DEFAULT_PREP_TIME_MINUTES,
      tags: props.tags ? (props.tags.split(',').filter(Boolean) as TagId[]) : [DEFAULT_TAG],
      imageUrl: photoUrl || props.imageUrl || CURATED_IMAGES[0]!,
      photoInDoc: hasPhoto,
      ingredients,
      steps,
      saved: readOnly ? isLocallySaved(file.id) : props.saved === 'true',
      docUrl: file.webViewLink || fallbackDocUrl(file.id),
      updatedAt: file.modifiedTime || new Date().toISOString(),
      authorName: file.owners?.[0]?.displayName,
      readOnly,
    };
  }

  /**
   * Google blocks its document image links for other sites, so the photo is taken from a .docx
   * export of the document (Drive allows that). The result is cached per document version,
   * so the export happens once per device and edit.
   */
  private async loadDocPhoto(docId: string, modifiedTime: string | undefined): Promise<string | undefined> {
    const cacheKey = `/${PHOTO_CACHE_PATH}/${docId}/${modifiedTime ?? ''}`;
    try {
      const cache = await caches.open(PHOTO_CACHE_NAME);
      const cached = await cache.match(cacheKey);
      if (cached) return URL.createObjectURL(await cached.blob());

      const photo = await this.exportDocPhoto(docId);
      if (!photo) return undefined;
      for (const stale of await cache.keys()) {
        if (stale.url.includes(`/${PHOTO_CACHE_PATH}/${docId}/`)) await cache.delete(stale);
      }
      await cache.put(cacheKey, new Response(photo));
      return URL.createObjectURL(photo);
    } catch {
      // No cache available (private mode, insecure page): still show the photo
      return this.exportDocPhoto(docId).then(
        (photo) => photo && URL.createObjectURL(photo),
        () => undefined
      );
    }
  }

  private async exportDocPhoto(docId: string): Promise<Blob | undefined> {
    const res = await fetch(`${DRIVE_API}/files/${docId}/export?mimeType=${encodeURIComponent(DOCX_MIME_TYPE)}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) return undefined;
    return extractFirstDocxImage(await res.arrayBuffer());
  }

  /** An empty or restricted document is shown as a recipe without ingredients and steps */
  private async readDocContent(docId: string): Promise<{ ingredients: string[]; steps: string[]; hasPhoto: boolean }> {
    try {
      const doc = await this.request<GoogleDocJson>(`${DOCS_API}/documents/${docId}`);
      return { ...parseGoogleDocBody(doc), hasPhoto: Boolean(findDocTopPhoto(doc)) };
    } catch {
      return { ingredients: [], steps: [], hasPhoto: false };
    }
  }

  /**
   * Drive `appProperties` allow ~124 bytes per entry, so only short URLs are stored.
   * `null` values remove a property on PATCH and are dropped on create.
   */
  private buildAppProperties(
    recipe: Omit<RecipeInput, 'ingredients' | 'steps'>,
    hasPhoto: boolean,
    forCreate: boolean
  ) {
    const props: Record<string, string | null> = {
      prepTime: String(recipe.prepTime),
      tags: recipe.tags.join(','),
      imageUrl: hasPhoto || recipe.imageUrl.length > 100 ? null : recipe.imageUrl,
      saved: String(recipe.saved),
    };
    return forCreate ? Object.fromEntries(Object.entries(props).filter(([, v]) => v !== null)) : props;
  }

  /** Creates a new Google Doc in the family folder and writes the recipe body */
  async createRecipe(input: RecipeDraft): Promise<Recipe> {
    const { photo, ...recipeInput } = input;
    const folderId = await this.ensureFamilyFolder();
    let docId: string | undefined;

    try {
      const file = await this.request<DriveFile>(`${DRIVE_API}/files?fields=id,name,webViewLink,modifiedTime`, {
        method: 'POST',
        body: JSON.stringify({
          name: input.title,
          mimeType: 'application/vnd.google-apps.document',
          parents: [folderId],
          appProperties: this.buildAppProperties(recipeInput, Boolean(photo), true),
        }),
      });
      docId = file.id;
      await this.writeDocBody(file.id, recipeInput, { photo, clearFirst: false });

      return {
        ...recipeInput,
        imageUrl: photo ? URL.createObjectURL(photo) : recipeInput.imageUrl,
        photoInDoc: Boolean(photo),
        id: file.id,
        docUrl: file.webViewLink || fallbackDocUrl(file.id),
        updatedAt: file.modifiedTime || new Date().toISOString(),
      };
    } catch (error) {
      // Leave nothing half-made behind, otherwise every retry adds another broken doc
      if (docId) await this.trashFile(docId).catch(() => undefined);
      throw error;
    }
  }

  /** Updates Drive metadata and rewrites the Google Doc; the photo is replaced, kept or removed */
  async updateRecipe(recipe: Recipe, photo?: Blob): Promise<Recipe> {
    const keepPhoto = !photo && Boolean(recipe.photoInDoc);

    await this.patchFile(recipe.id, {
      name: recipe.title,
      appProperties: this.buildAppProperties(recipe, Boolean(photo) || keepPhoto, false),
    });

    await this.writeDocBody(recipe.id, recipe, { photo, keepPhoto, clearFirst: true });

    return {
      ...recipe,
      imageUrl: photo ? URL.createObjectURL(photo) : recipe.imageUrl,
      photoInDoc: Boolean(photo) || keepPhoto,
      updatedAt: new Date().toISOString(),
    };
  }

  /** Fast toggle for the saved heart state via Drive appProperties */
  async toggleSaved(recipe: Recipe): Promise<Recipe> {
    const nextSaved = !recipe.saved;
    if (recipe.readOnly) {
      setLocallySaved(recipe.id, nextSaved);
      return { ...recipe, saved: nextSaved };
    }
    await this.patchFile(recipe.id, { appProperties: { saved: String(nextSaved) } });
    return { ...recipe, saved: nextSaved };
  }

  private async patchFile(fileId: string, changes: Record<string, unknown>): Promise<void> {
    await this.request<unknown>(`${DRIVE_API}/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    });
  }

  private trashFile(fileId: string): Promise<void> {
    return this.patchFile(fileId, { trashed: true });
  }

  /** Moves the Google Doc (with its photo inside) to trash */
  async deleteRecipe(recipe: Recipe): Promise<void> {
    await this.trashFile(recipe.id);
  }

  /** Lists all Google Drive collaborators on the shared family folder (empty when Google hides them from this user) */
  async listCollaborators(): Promise<Collaborator[]> {
    const folderId = await this.ensureFamilyFolder();
    const fields = encodeURIComponent('permissions(id,emailAddress,displayName,role,type)');
    const data = await this.request<{ permissions?: DrivePermission[] }>(
      `${DRIVE_API}/files/${folderId}/permissions?fields=${fields}`
    ).catch(() => ({ permissions: [] as DrivePermission[] }));
    return (data.permissions ?? [])
      .filter((permission) => permission.type === 'user')
      .map((permission) => ({
        id: permission.id,
        email: permission.emailAddress || '',
        displayName: permission.displayName || permission.emailAddress || 'User',
        role: toCollaboratorRole(permission.role),
      }));
  }

  /** Shares the entire family folder with a collaborator via Google Drive Permissions API */
  async addCollaborator(email: string, role: 'writer' | 'reader'): Promise<Collaborator> {
    const folderId = await this.ensureFamilyFolder();
    const created = await this.request<DrivePermission>(
      `${DRIVE_API}/files/${folderId}/permissions?sendNotificationEmail=true&fields=id,emailAddress,displayName,role`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'user',
          role,
          emailAddress: email,
        }),
      }
    );
    return {
      id: created.id,
      email: created.emailAddress || email,
      displayName: created.displayName || nameFromEmail(email),
      role,
    };
  }

  /** Hides or shows a folder of someone else in the app; the next lookup applies it */
  setSharedFolderHidden(folderId: string, hidden: boolean): void {
    setFolderHidden(folderId, hidden);
    this.folderId = null;
  }

  /** The user leaves a folder someone shared with them by removing their own access to it */
  async leaveSharedFolder(folderId: string): Promise<void> {
    const about = await this.request<{ user?: { permissionId?: string; emailAddress?: string } }>(
      `${DRIVE_API}/about?fields=user(permissionId,emailAddress)`
    );
    const myEmail = about.user?.emailAddress?.toLowerCase();
    // Google may know the own permission of the folder under another ID than the account's, so the
    // folder's own list (when Google shows it to this user) is asked first and matched by e-mail
    const listed = await this.request<{ permissions?: DrivePermission[] }>(
      `${DRIVE_API}/files/${folderId}/permissions?fields=${encodeURIComponent('permissions(id,emailAddress,type)')}`
    ).catch(() => ({ permissions: [] as DrivePermission[] }));
    const candidates = new Set<string>();
    for (const permission of listed.permissions ?? []) {
      if (permission.type === 'user' && myEmail && permission.emailAddress?.toLowerCase() === myEmail) {
        candidates.add(permission.id);
      }
    }
    if (about.user?.permissionId) candidates.add(about.user.permissionId);
    if (candidates.size === 0) throw new Error('Google did not tell which access is yours');

    let lastError: unknown;
    for (const permissionId of candidates) {
      try {
        await this.request<void>(`${DRIVE_API}/files/${folderId}/permissions/${permissionId}`, { method: 'DELETE' });
        // The next lookup must not keep the folder (it may also have been the place for new recipes)
        this.folderId = null;
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  /** Removes a collaborator from the shared family folder */
  async removeCollaborator(permissionId: string): Promise<void> {
    const folderId = await this.ensureFamilyFolder();
    await this.request<void>(`${DRIVE_API}/files/${folderId}/permissions/${permissionId}`, {
      method: 'DELETE',
    });
  }
}

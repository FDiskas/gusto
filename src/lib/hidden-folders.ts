const STORAGE_KEY = 'gusto_hidden_folders_v1';

export function loadHiddenFolders(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

/**
 * Folders shared with the user that the app does not show. A reader cannot remove their own access
 * through Google's API, so this is how they get a folder out of the way, on this device only.
 */
export function setFolderHidden(folderId: string, hidden: boolean): void {
  const ids = loadHiddenFolders();
  if (hidden) ids.add(folderId);
  else ids.delete(folderId);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage unavailable: the folder simply stays visible
  }
}

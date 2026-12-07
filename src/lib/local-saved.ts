const STORAGE_KEY = 'gusto_saved_readonly_v1';

function readIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

/**
 * Hearts on recipes shared as view-only. Google does not let a reader change the document's
 * properties, so the heart is remembered on this device only.
 */
export function isLocallySaved(recipeId: string): boolean {
  return readIds().has(recipeId);
}

export function setLocallySaved(recipeId: string, saved: boolean): void {
  const ids = readIds();
  if (saved) ids.add(recipeId);
  else ids.delete(recipeId);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage unavailable: the heart is simply not remembered
  }
}

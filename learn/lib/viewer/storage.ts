/** Browser storage that never throws (private mode, quota, server render). */
type StorageKind = 'local' | 'session';

function getStorage(kind: StorageKind): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStorage(kind: StorageKind, key: string): string | null {
  try {
    return getStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorage(kind: StorageKind, key: string, value: string | null) {
  try {
    const storage = getStorage(kind);
    if (!storage) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage is best-effort.
  }
}

export function readJsonStorage<T>(kind: StorageKind, key: string, isValid: (value: unknown) => value is T): T | null {
  const raw = readStorage(kind, key);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValid(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** localStorage-compatible object for libraries that take a Storage, safe during server render. */
export const safeLocalStorage: Pick<Storage, 'getItem' | 'setItem'> = {
  getItem: (key) => readStorage('local', key),
  setItem: (key, value) => writeStorage('local', key, value),
};

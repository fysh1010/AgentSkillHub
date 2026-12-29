/**
 * 本地偏好存储的统一读写：所有 localStorage 访问集中在这里，
 * 存储不可用、损坏或配额不足时静默回退，不让界面报错。
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStored(key: string, fallback: string, storage: StorageLike | null = defaultStorage()): string {
  try {
    const value = storage?.getItem(key);
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: string, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(key, value);
  } catch {
    /* 本地存储不可用时忽略，不影响本次操作。 */
  }
}

export function removeStored(key: string, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem?.(key);
  } catch {
    /* 忽略。 */
  }
}

export function readStoredJson<T>(key: string, fallback: T, storage: StorageLike | null = defaultStorage()): T {
  const raw = readStored(key, "", storage);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStoredJson(key: string, value: unknown, storage: StorageLike | null = defaultStorage()): void {
  try {
    writeStored(key, JSON.stringify(value), storage);
  } catch {
    /* 序列化失败时忽略。 */
  }
}

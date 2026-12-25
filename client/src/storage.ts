// Small, failure-proof browser storage helpers.

export function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether it was really stored (it isn't in private mode, or when it's full). */
export function write(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    // storage unavailable (private mode): the app still works, it just can't auto-rejoin
    return false;
  }
}

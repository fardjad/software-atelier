import { useEffect, useState } from "react";

const PREFIX = "atelier-ui:";

export function readUiState<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${key}`);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeUiState<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function usePersistedState<T>(
  key: string,
  defaultValue: T,
  validate?: (raw: unknown) => raw is T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const stored = readUiState<unknown>(key, undefined);
    if (stored === undefined) return defaultValue;
    if (validate) return validate(stored) ? stored : defaultValue;
    return stored as T;
  });

  useEffect(() => {
    writeUiState(key, value);
  }, [key, value]);

  return [value, setValue];
}

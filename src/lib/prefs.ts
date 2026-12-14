import { useEffect, useState } from "react";

/** Stato che resta uguale tra una pagina e l'altra e tra una visita e l'altra (salvato nel browser). */
export function usePref<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const full = `ripartitura:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(full);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(full, JSON.stringify(value));
    } catch {
      /* spazio esaurito o navigazione privata: pazienza */
    }
  }, [full, value]);
  return [value, setValue];
}

'use client';

import { useEffect, useState } from 'react';

/**
 * Reads one query parameter once on mount (e.g. `?new=1` from the Add menu) and removes it from
 * the address bar so a refresh doesn't reopen the same dialog. Avoids useSearchParams so pages
 * stay statically renderable.
 */
export function useQueryFlag(name: string): [string | null, () => void] {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const v = url.searchParams.get(name);
    if (v == null) return;
    setValue(v);
    url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url.pathname + (url.search ? url.search : '') + url.hash);
  }, [name]);
  return [value, () => setValue(null)];
}

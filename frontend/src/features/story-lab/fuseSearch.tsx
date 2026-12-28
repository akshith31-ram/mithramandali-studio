import React, { useMemo } from 'react';
import Fuse, { FuseOptionKey, FuseResultMatch } from 'fuse.js';

export interface SearchHit<T> {
  item: T;
  matches?: readonly FuseResultMatch[];
}

export function useFuseSearch<T>(
  items: T[],
  keys: Array<FuseOptionKey<T>>,
  query: string,
  threshold = 0.36
): SearchHit<T>[] {
  const fuse = useMemo(
    () =>
      new Fuse(items, {
        keys,
        includeMatches: true,
        threshold,
        ignoreLocation: true,
        minMatchCharLength: 1,
      }),
    [items, keys, threshold]
  );

  return useMemo(() => {
    const clean = query.trim();
    if (!clean) {
      return items.map((item) => ({ item }));
    }
    return fuse.search(clean).map((res) => ({
      item: res.item,
      matches: res.matches,
    }));
  }, [fuse, items, query]);
}

export function HighlightMatch({
  text,
  matches,
  fieldKey,
}: {
  text: string;
  matches?: readonly FuseResultMatch[];
  fieldKey: string;
}) {
  if (!text) return null;
  const match = matches?.find((m) => m.key === fieldKey && m.indices && m.indices.length > 0);
  if (!match || !match.indices) {
    return <>{text}</>;
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of match.indices) {
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    parts.push(
      <mark
        key={`${start}-${end}`}
        className="bg-[var(--mandali-gold)]/30 text-[var(--mandali-gold-ink)] rounded-[2px] px-0.5 font-medium"
      >
        {text.slice(start, end + 1)}
      </mark>
    );
    cursor = end + 1;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
}

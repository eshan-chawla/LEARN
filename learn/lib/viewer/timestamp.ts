/** Parses `?t=` style values: plain seconds ("95") or "1h2m3s" / "4m10s" / "30s". */
export function parseTimestampParam(value: string | null | undefined): number | null {
  if (!value) return null;

  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);

  const matches = [...trimmed.matchAll(/(\d+)(h|m|s)/g)];
  if (matches.length === 0) return null;

  let totalSeconds = 0;
  for (const match of matches) {
    const amount = Number(match[1]);
    if (match[2] === 'h') totalSeconds += amount * 3600;
    if (match[2] === 'm') totalSeconds += amount * 60;
    if (match[2] === 's') totalSeconds += amount;
  }
  return totalSeconds;
}

/** Parses a 1-based page number; anything else is null. */
export function parsePageParam(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) return null;
  const page = Number(value.trim());
  return page >= 1 ? page : null;
}

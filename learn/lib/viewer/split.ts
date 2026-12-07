/**
 * Split view for the class viewer: a second item (a PDF, or a video beside a PDF) shown next to the
 * main one. Stored in the URL as `?split=book:<id>` or `?split=video:<id>`, plus where it opens
 * (`sp=<page>` for a PDF, `st=<seconds>` for a video). Pure functions only.
 */
import type { ContentKind } from '@/lib/class-content/order';
import { parsePageParam, parseTimestampParam } from '@/lib/viewer/timestamp';

export interface ViewerItemRef {
  kind: ContentKind;
  id: string;
}

export interface SplitTarget extends ViewerItemRef {
  /** PDF page to open at. */
  page: number | null;
  /** Video time (seconds) to start at. */
  seconds: number | null;
}

export const SPLIT_PARAM = 'split';
export const SPLIT_PAGE_PARAM = 'sp';
export const SPLIT_TIME_PARAM = 'st';

interface ParamReader {
  get(name: string): string | null;
}

export function sameItem(a: ViewerItemRef | null | undefined, b: ViewerItemRef | null | undefined) {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

/** An item can sit beside the main one unless it is the same item, or both are videos. */
export function canSplit(primary: ViewerItemRef, candidate: ViewerItemRef) {
  if (sameItem(primary, candidate)) return false;
  return !(primary.kind === 'video' && candidate.kind === 'video');
}

export function parseSplit(params: ParamReader | null | undefined, primary: ViewerItemRef): SplitTarget | null {
  const raw = params?.get(SPLIT_PARAM);
  const match = raw ? /^(book|video):([A-Za-z0-9-]{1,64})$/.exec(raw.trim()) : null;
  if (!match) return null;

  const ref: ViewerItemRef = { kind: match[1] as ContentKind, id: match[2] };
  if (!canSplit(primary, ref)) return null;

  return {
    ...ref,
    page: ref.kind === 'book' ? parsePageParam(params?.get(SPLIT_PAGE_PARAM)) : null,
    seconds: ref.kind === 'video' ? parseTimestampParam(params?.get(SPLIT_TIME_PARAM)) : null,
  };
}

/** Writes (or clears) the split params, leaving every other param alone. */
export function writeSplitParams(params: URLSearchParams, split: SplitTarget | null) {
  params.delete(SPLIT_PARAM);
  params.delete(SPLIT_PAGE_PARAM);
  params.delete(SPLIT_TIME_PARAM);
  if (!split) return params;

  params.set(SPLIT_PARAM, `${split.kind}:${split.id}`);
  if (split.kind === 'book' && split.page !== null && split.page > 1) params.set(SPLIT_PAGE_PARAM, String(Math.trunc(split.page)));
  if (split.kind === 'video' && split.seconds !== null && split.seconds > 0) params.set(SPLIT_TIME_PARAM, String(Math.floor(split.seconds)));
  return params;
}

export type NavigatorAction = 'none' | 'split' | 'navigate';

/**
 * What a plain click on a navigator row does: an item of the other kind opens beside the main one
 * (so a playing video keeps playing); an item of the same kind becomes the main item.
 */
export function navigatorClickAction(primary: ViewerItemRef, split: ViewerItemRef | null, row: ViewerItemRef): NavigatorAction {
  if (sameItem(primary, row) || sameItem(split, row)) return 'none';
  return row.kind !== primary.kind && canSplit(primary, row) ? 'split' : 'navigate';
}

export interface ViewerHrefOptions {
  page?: number | null;
  seconds?: number | null;
  split?: SplitTarget | null;
  extra?: Record<string, string>;
}

export function viewerHref(slug: string, item: ViewerItemRef, options: ViewerHrefOptions = {}) {
  const params = new URLSearchParams();
  if (item.kind === 'book' && options.page && options.page > 1) params.set('page', String(Math.trunc(options.page)));
  if (item.kind === 'video' && options.seconds && options.seconds > 0) params.set('t', String(Math.floor(options.seconds)));
  if (options.split && canSplit(item, options.split)) writeSplitParams(params, options.split);
  for (const [key, value] of Object.entries(options.extra ?? {})) params.set(key, value);

  const query = params.toString();
  return `/dashboard/class/${slug}/${item.kind}/${item.id}${query ? `?${query}` : ''}`;
}

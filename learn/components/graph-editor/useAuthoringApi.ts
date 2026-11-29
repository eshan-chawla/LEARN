'use client';

import { useCallback } from 'react';
import type { GraphIssue } from '@/lib/tutor/graph-validate';

/** Error from the authoring API, keeping the HTTP status and any validation issues. */
export class AuthoringApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues: GraphIssue[] = []
  ) {
    super(message);
  }
}

/** Authenticated JSON requests to /api/classes/[classId]/concept-graph/... */
export function useAuthoringApi(classId: string, getAccessToken: () => Promise<string | null>) {
  return useCallback(
    async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path = '', body?: unknown): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new AuthoringApiError('Your session expired. Please sign in again.', 401);
      const response = await fetch(`/api/classes/${classId}/concept-graph${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new AuthoringApiError(payload.error ?? `Request failed (${response.status})`, response.status, payload.issues ?? []);
      }
      return payload as T;
    },
    [classId, getAccessToken]
  );
}

/** Downloads a value as a pretty-printed JSON file. */
export function downloadJson(filename: string, value: unknown) {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

import { describe, expect, it, vi } from 'vitest';
import { AuthoringTriggerError, createAuthoringTrigger } from '@/lib/graph-authoring/modal-authoring';

const TASK = { task: 'draft_graph', draft_id: 'd1', class_id: 'c1', mode: 'new' } as const;

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('createAuthoringTrigger', () => {
  it('posts the task with the shared secret', async () => {
    const fetchImpl = respond(200, { success: true });
    await createAuthoringTrigger({ url: 'https://modal/authoring', secret: 's3cret' }, fetchImpl as unknown as typeof fetch)(TASK);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://modal/authoring');
    expect(JSON.parse(String(init.body))).toEqual({ webhook_secret: 's3cret', ...TASK });
  });

  it('503 when not configured', async () => {
    const error = await createAuthoringTrigger({ url: '', secret: '' })(TASK).catch((e) => e);
    expect(error).toBeInstanceOf(AuthoringTriggerError);
    expect(error.status).toBe(503);
  });

  it('502 when Modal refuses or is unreachable', async () => {
    const refused = await createAuthoringTrigger({ url: 'u', secret: 's' }, respond(200, { success: false, error: 'Unauthorized webhook request' }) as unknown as typeof fetch)(TASK).catch((e) => e);
    expect(refused).toMatchObject({ status: 502 });
    expect(refused.message).toContain('Unauthorized webhook request');
    const down = await createAuthoringTrigger({ url: 'u', secret: 's' }, (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch)(TASK).catch((e) => e);
    expect(down).toMatchObject({ status: 502 });
    const http = await createAuthoringTrigger({ url: 'u', secret: 's' }, respond(500, {}) as unknown as typeof fetch)(TASK).catch((e) => e);
    expect(http.message).toContain('HTTP 500');
  });
});

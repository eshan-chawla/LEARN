/**
 * Starts long-running authoring jobs on Modal (modal/webhooks/authoring.py): AI graph drafts and
 * AI question generation. The webhook only enqueues (`.spawn`) and answers immediately; the job
 * reports progress by writing the draft / quiz_generation_jobs row with the service key.
 */
export type AuthoringTask =
  | { task: 'draft_graph'; draft_id: string; class_id: string; mode: 'new' | 'extend' }
  | { task: 'generate_quiz'; job_id: string; class_id: string; concept_ids: string[]; created_by: string; per_concept?: number };

export class AuthoringTriggerError extends Error {
  constructor(
    message: string,
    /** 503: not configured on this deployment; 502: Modal refused or was unreachable. */
    readonly status: 502 | 503
  ) {
    super(message);
    this.name = 'AuthoringTriggerError';
  }
}

export type AuthoringTrigger = (task: AuthoringTask) => Promise<void>;

/** Cold starts are usually a few seconds; the webhook itself does no work. */
const TRIGGER_TIMEOUT_MS = 20_000;

export function createAuthoringTrigger(
  env: { url?: string; secret?: string } = {},
  fetchImpl: typeof fetch = fetch
): AuthoringTrigger {
  const url = env.url ?? process.env.MODAL_AUTHORING_WEBHOOK_URL;
  const secret = env.secret ?? process.env.MODAL_WEBHOOK_SECRET;

  return async (task) => {
    if (!url || !secret) {
      throw new AuthoringTriggerError(
        'AI authoring is not configured on this deployment. Set MODAL_AUTHORING_WEBHOOK_URL and MODAL_WEBHOOK_SECRET.',
        503
      );
    }
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhook_secret: secret, ...task }),
        cache: 'no-store',
        signal: AbortSignal.timeout(TRIGGER_TIMEOUT_MS),
      });
    } catch (error) {
      throw new AuthoringTriggerError(`Could not reach the AI service: ${error instanceof Error ? error.message : String(error)}`, 502);
    }
    const payload = (await response.json().catch(() => null)) as { success?: boolean; error?: unknown } | null;
    if (!response.ok || !payload?.success) {
      const detail = typeof payload?.error === 'string' ? payload.error : `HTTP ${response.status}`;
      throw new AuthoringTriggerError(`The AI service refused the request: ${detail}`, 502);
    }
  };
}

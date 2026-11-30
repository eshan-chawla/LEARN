import { NextResponse } from 'next/server';
import type { BankResult } from '@/lib/quiz-bank/service';

export function bankResponse<T extends object>(result: BankResult<T>, successStatus = 200): Response {
  if (!result.ok) {
    return NextResponse.json({ error: result.error, ...(result.issues ? { issues: result.issues } : {}) }, { status: result.status });
  }
  const body: Record<string, unknown> = { ...result };
  delete body.ok;
  return NextResponse.json(body, { status: successStatus });
}

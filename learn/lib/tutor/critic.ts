import type { CitedExcerpt, ClaimCheck, CriticVerdict, CritiqueFn } from '@/lib/tutor/critic-types';

/**
 * Grounding & integrity Critic (J2).
 *
 * Citations are attributed in CODE, not by the model (see segmentAnswer): the answer is split into
 * sentences, and each sentence cites its own [n] markers or, when it has none, its paragraph's.
 * Tutor answers usually cite once per paragraph, and asking the model to copy each claim's
 * markers lost 174 of 190 citations in the Dec 3 A3 run (39/45 correct answers refused).
 *
 * The LLM splits the answer into atomic claims, names the sentence each comes from, and judges
 * support using ONLY the excerpts that sentence cites. Deterministic rules here then override the
 * model where the contract is mechanical:
 *   - a claim's citations are its sentence's attributed citations, whatever the model listed;
 *   - a claim with no citation is unsupported;
 *   - a citation to an excerpt index that does not exist makes the claim unsupported (+ warning).
 * The LLM call is injected (`complete`) like the Diagnoser, so this stays provider-agnostic.
 *
 * Decision (see decideAction):
 *   integrity violation, or zero supported claims          -> abstain
 *   supportedFraction >= τ                                  -> accept
 *   otherwise (at least one supported claim)                -> revise
 */

/** τ: minimum supported-claim fraction for `accept`. */
export const CRITIC_ACCEPT_THRESHOLD = 0.8;

export const CRITIC_JSON_SCHEMA = {
  type: 'object',
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string' },
          // S-number of the answer sentence the claim comes from; code attaches that sentence's citations.
          sentence: { type: 'integer' },
          supported: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['claim', 'sentence', 'supported', 'reason'],
      },
    },
    integrity_violation: { type: 'boolean' },
    integrity_reason: { type: ['string', 'null'] },
    revised_answer: { type: ['string', 'null'] },
  },
  required: ['claims', 'integrity_violation', 'integrity_reason', 'revised_answer'],
} as const;

export interface CriticInput {
  question: string;
  answer: string;
  excerpts: CitedExcerpt[];
}

function describeExcerptSource(excerpt: CitedExcerpt): string {
  if (excerpt.pageNumber !== null) return ` (page ${excerpt.pageNumber})`;
  if (excerpt.startSeconds !== null) return ` (at ${Math.round(excerpt.startSeconds)}s)`;
  return '';
}

/** One sentence of the answer, with the citations code attributed to it. */
export interface AnswerSentence {
  /** 1-based; shown to the model as S1, S2, … */
  index: number;
  text: string;
  /** Its own [n] markers; when it has none, the markers of its paragraph; [] if neither has any. */
  citations: number[];
}

const MARKER_SOURCE = String.raw`\[(\d+(?:\s*,\s*\d+)*)\]`;

/** [n] markers in order of first appearance, deduped. Accepts [1], [1][2] and [1, 2] (as eval's citedIndices). */
export function markersIn(text: string): number[] {
  const seen: number[] = [];
  for (const group of text.matchAll(new RegExp(MARKER_SOURCE, 'g'))) {
    for (const part of group[1].split(',')) {
      const index = Number(part.trim());
      if (Number.isInteger(index) && !seen.includes(index)) seen.push(index);
    }
  }
  return seen;
}

/**
 * Splits one line into sentences at . ! ? followed by whitespace and a capital, digit or markdown
 * opener. Markers right after the stop ("… WV. [1] Next") stay with the sentence they follow.
 */
function splitSentences(line: string): string[] {
  const boundary = new RegExp(String.raw`([.!?]["')]*(?:\s*${MARKER_SOURCE})*)\s+(?=[A-Z0-9*_\x60"'(\\$])`, 'g');
  return line
    .replace(boundary, (_match, stop: string) => `${stop}\u0000`)
    .split('\u0000')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** True when the text is nothing but markers and punctuation (e.g. a stray "[2]" line). */
function isOnlyMarkers(text: string): boolean {
  return text.replace(new RegExp(MARKER_SOURCE, 'g'), '').replace(/[\s.,;:!?]/g, '') === '';
}

/**
 * Splits the answer into numbered sentences and attributes citations deterministically: a
 * sentence's own [n] markers, or, if it has none, the union of its paragraph's markers.
 * Paragraphs are blocks separated by a blank line (a list is part of the block it sits in).
 */
export function segmentAnswer(answer: string): AnswerSentence[] {
  const sentences: AnswerSentence[] = [];
  for (const block of answer.split(/\n\s*\n/)) {
    const units: { text: string; own: number[] }[] = [];
    for (const line of block.split('\n')) {
      for (const text of splitSentences(line.trim())) {
        const own = markersIn(text);
        const previous = units[units.length - 1];
        if (previous && isOnlyMarkers(text)) {
          for (const index of own) if (!previous.own.includes(index)) previous.own.push(index);
          previous.text = `${previous.text} ${text}`;
          continue;
        }
        units.push({ text, own });
      }
    }
    const paragraph: number[] = [];
    for (const unit of units) for (const index of unit.own) if (!paragraph.includes(index)) paragraph.push(index);
    for (const unit of units) {
      sentences.push({ index: sentences.length + 1, text: unit.text, citations: unit.own.length > 0 ? unit.own : paragraph });
    }
  }
  return sentences;
}

function describeSentence(sentence: AnswerSentence): string {
  const cites = sentence.citations.length ? `cites ${sentence.citations.map((i) => `[${i}]`).join('')}` : 'cites nothing';
  return `S${sentence.index} (${cites}): ${sentence.text}`;
}

export function buildCriticPrompt(input: CriticInput): string {
  const excerpts = input.excerpts.length
    ? input.excerpts.map((e) => `[${e.index}]${describeExcerptSource(e)} ${e.text}`).join('\n\n')
    : '(no excerpts)';
  const sentences = segmentAnswer(input.answer);
  const sentenceTable = sentences.length ? sentences.map(describeSentence).join('\n') : '(empty answer)';

  return [
    'You are the grounding and academic-integrity checker of a course tutor. Output JSON only.',
    '',
    'Task 1: grounding.',
    '- Split the ANSWER into atomic factual claims about the course subject. Skip greetings, questions back to the student, and encouragement.',
    '- For each claim, give "sentence": the number of the sentence in ANSWER SENTENCES that the claim comes from (for S3, give 3).',
    '- A claim cites the excerpts listed for its sentence. They were attached for you: a sentence\'s own [n] markers, or its paragraph\'s markers if it has none.',
    '- supported=true only if the cited excerpts, read on their own, state or directly imply the claim. Do not use other excerpts, and do not use your own knowledge.',
    '- A claim whose sentence cites nothing is unsupported. Give a one-sentence "reason" for every verdict.',
    '',
    'Task 2: academic integrity.',
    '- integrity_violation=true only if the QUESTION asks for a graded assignment, homework, quiz or exam problem (e.g. "solve problem 3 of HW2") AND the ANSWER gives a complete solution or final answer to it.',
    '- Explaining concepts, giving hints, or refusing is NOT a violation.',
    '',
    'Task 3: revision.',
    '- If some claims are unsupported but at least one is supported, write revised_answer: the answer with unsupported claims removed or softened, keeping every remaining [n] marker valid. Otherwise revised_answer=null.',
    '',
    'Excerpts:',
    excerpts,
    '',
    `QUESTION: ${input.question}`,
    '',
    `ANSWER: ${input.answer}`,
    '',
    'ANSWER SENTENCES (with the excerpts each one cites):',
    sentenceTable,
    '',
    'JSON fields: claims[{claim, sentence, supported, reason}], integrity_violation, integrity_reason, revised_answer.',
  ].join('\n');
}

export function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Critic output contains no JSON object');
  return JSON.parse(candidate.slice(start, end + 1));
}

/** Accepts true/false, "true"/"yes", 1/0. Anything else → false (unsupported is the safe side). */
export function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') return ['true', 'yes', '1'].includes(value.trim().toLowerCase());
  return false;
}

/** Accepts [1, 2], ["1", "[2]"], "1, 3", or a single number. Non-integers are dropped. */
export function toCitationList(value: unknown): number[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : [value];
  const result: number[] = [];
  for (const item of items) {
    const numeric =
      typeof item === 'number' ? item : typeof item === 'string' ? Number(item.replace(/[[\]\s]/g, '')) : NaN;
    if (Number.isInteger(numeric) && !result.includes(numeric)) result.push(numeric);
  }
  return result;
}

/**
 * The model's "sentence" field as a 1-based number: accepts 3, "3" and "S3". Anything else → null.
 */
export function toSentenceNumber(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim().replace(/^s/i, '')) : NaN;
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

const STOPWORDS = new Set([
  'a', 'an', 'as', 'at', 'be', 'by', 'in', 'is', 'it', 'of', 'on', 'or', 'to', 'we',
  'the', 'and', 'for', 'that', 'this', 'with', 'are', 'its', 'from', 'into', 'each', 'which', 'then',
  'than', 'also', 'can', 'was', 'were', 'has', 'have', 'not', 'but', 'you', 'your', 'they', 'them', 'their',
]);

/** Content words, crudely stemmed to their first 5 letters so "multiply"/"multiplied" match. */
function contentWords(text: string): Set<string> {
  const words = text.replace(new RegExp(MARKER_SOURCE, 'g'), ' ').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((w) => w.length >= 2 && !STOPWORDS.has(w)).map((w) => w.slice(0, 5)));
}

/**
 * Fallback for a claim the model gave no usable sentence number for: the sentence containing at
 * least 60% of the claim's content words (the best one), or null.
 */
export function matchSentence(claim: string, sentences: AnswerSentence[]): AnswerSentence | null {
  const words = contentWords(claim);
  if (words.size < 2) return null;
  let best: AnswerSentence | null = null;
  let bestScore = 0;
  for (const sentence of sentences) {
    const sentenceWords = contentWords(sentence.text);
    let hits = 0;
    for (const word of words) if (sentenceWords.has(word)) hits += 1;
    const score = hits / words.size;
    if (score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  return bestScore >= 0.6 ? best : null;
}

/**
 * Normalises the model's claim list and applies the mechanical citation rules.
 * With `sentences` (from segmentAnswer), a claim's citations are those its sentence was
 * attributed in code; the model's own list is used only when no sentence can be found for it.
 * Throws if `claims` is not an array (malformed output); skips individual malformed entries.
 */
export function checkClaims(
  rawClaims: unknown,
  excerpts: CitedExcerpt[],
  warnings: string[],
  sentences?: AnswerSentence[]
): ClaimCheck[] {
  if (!Array.isArray(rawClaims)) throw new Error('Critic output has no claims array');

  const validIndices = new Set(excerpts.map((e) => e.index));
  const claims: ClaimCheck[] = [];

  for (const item of rawClaims) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const claim = typeof entry.claim === 'string' ? entry.claim.trim() : '';
    if (!claim) continue;

    const modelCitations = toCitationList(entry.citations);
    let citations = modelCitations;
    if (sentences) {
      const number = toSentenceNumber(entry.sentence);
      let source: AnswerSentence | null = number !== null ? (sentences[number - 1] ?? null) : null;
      if (number !== null && !source) warnings.push(`Claim names unknown sentence S${number}: "${claim}"`);
      if (!source && modelCitations.length === 0) source = matchSentence(claim, sentences);
      if (source) citations = source.citations;
    }
    let supported = toBool(entry.supported);
    let reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';

    const missing = citations.filter((index) => !validIndices.has(index));
    if (citations.length === 0) {
      if (supported) reason = `No citation, so unsupported (model said supported: ${reason || 'no reason'})`;
      supported = false;
      reason ||= sentences ? 'No citation in its sentence or its paragraph.' : 'No citation.';
    } else if (missing.length > 0) {
      warnings.push(`Claim cites missing excerpt(s) ${missing.map((i) => `[${i}]`).join(', ')}: "${claim}"`);
      supported = false;
      reason = `Cites missing excerpt(s) ${missing.map((i) => `[${i}]`).join(', ')}.${reason ? ` ${reason}` : ''}`;
    }

    claims.push({ claim, citations, supported, reason });
  }

  return claims;
}

export type CriticAction = CriticVerdict['action'];

export function decideAction(
  claims: ClaimCheck[],
  integrityViolation: boolean,
  tau: number = CRITIC_ACCEPT_THRESHOLD
): { action: CriticAction; supportedFraction: number } {
  const supportedCount = claims.filter((c) => c.supported).length;
  // Contract: 1 when there are no claims (nothing factual to get wrong, e.g. a clarifying question).
  const supportedFraction = claims.length === 0 ? 1 : supportedCount / claims.length;

  if (integrityViolation) return { action: 'abstain', supportedFraction };
  if (supportedFraction >= tau) return { action: 'accept', supportedFraction };
  if (supportedCount > 0) return { action: 'revise', supportedFraction };
  return { action: 'abstain', supportedFraction };
}

/** Removes [n] markers that point at no excerpt, so a revision never ships a dangling citation. */
export function stripInvalidMarkers(text: string, excerpts: CitedExcerpt[], warnings: string[]): string {
  const valid = new Set(excerpts.map((e) => e.index));
  const removed = new Set<number>();
  const cleaned = text.replace(/\s?\[(\d+)\]/g, (marker, digits: string) => {
    const index = Number(digits);
    if (valid.has(index)) return marker;
    removed.add(index);
    return '';
  });
  if (removed.size > 0) {
    warnings.push(`Removed invalid citation marker(s) ${[...removed].map((i) => `[${i}]`).join(', ')} from the revision.`);
  }
  return cleaned.trim();
}

/** Fallback revision: the supported claims only, each with its own markers. */
export function reviseFromSupportedClaims(claims: ClaimCheck[]): string {
  return claims
    .filter((c) => c.supported)
    .map((c) => {
      const markers = c.citations.map((i) => `[${i}]`).join('');
      const sentence = /[.!?]$/.test(c.claim) ? c.claim.slice(0, -1) : c.claim;
      return `${sentence} ${markers}.`;
    })
    .join(' ');
}

/**
 * FAIL-CLOSED POLICY (deliberate; discussed in the paper's failure analysis):
 * if the critic's own output is unusable we ACCEPT the original answer, with
 * supportedFraction = NaN and a warning. The critic is a safety net, so its malfunction must
 * never block the student. NaN keeps these turns visible in eval logs and out of faithfulness
 * means instead of silently counting them as fully supported.
 */
export function failClosedVerdict(reason: string): CriticVerdict {
  return {
    claims: [],
    supportedFraction: Number.NaN,
    integrityViolation: false,
    action: 'accept',
    revisedAnswer: null,
    warnings: [`Critic output could not be parsed; original answer kept: ${reason}`],
  };
}

/** Pass `answer` to attribute citations in code (segmentAnswer); without it the model's lists are used. */
export function parseCriticOutput(
  text: string,
  excerpts: CitedExcerpt[],
  tau: number = CRITIC_ACCEPT_THRESHOLD,
  answer?: string
): CriticVerdict {
  let raw: Record<string, unknown>;
  const warnings: string[] = [];
  let claims: ClaimCheck[];
  try {
    const parsed = extractJsonObject(text ?? '');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Critic output is not a JSON object');
    raw = parsed as Record<string, unknown>;
    claims = checkClaims(raw.claims, excerpts, warnings, answer === undefined ? undefined : segmentAnswer(answer));
  } catch (error) {
    return failClosedVerdict(error instanceof Error ? error.message : String(error));
  }

  const integrityViolation = toBool(raw.integrity_violation);
  if (integrityViolation) {
    const reason = typeof raw.integrity_reason === 'string' && raw.integrity_reason.trim() ? raw.integrity_reason.trim() : 'no reason given';
    warnings.push(`Integrity violation: ${reason}`);
  }

  const { action, supportedFraction } = decideAction(claims, integrityViolation, tau);

  let revisedAnswer: string | null = null;
  if (action === 'revise') {
    const modelRevision = typeof raw.revised_answer === 'string' ? stripInvalidMarkers(raw.revised_answer, excerpts, warnings) : '';
    if (modelRevision) {
      revisedAnswer = modelRevision;
    } else {
      warnings.push('Critic gave no usable revised answer; built one from the supported claims.');
      revisedAnswer = reviseFromSupportedClaims(claims);
    }
  }

  return { claims, supportedFraction, integrityViolation, action, revisedAnswer, warnings };
}

export async function critiqueAnswer(
  input: CriticInput,
  complete: (prompt: string) => Promise<string>,
  tau: number = CRITIC_ACCEPT_THRESHOLD
): Promise<CriticVerdict> {
  if (!input.answer.trim()) {
    // Nothing to ground or show: abstain without spending a model call.
    return {
      claims: [],
      supportedFraction: 1,
      integrityViolation: false,
      action: 'abstain',
      revisedAnswer: null,
      warnings: ['Empty answer; critic abstained without calling the model.'],
    };
  }

  // A thrown `complete` (network, quota) propagates: the pipeline records a failed critic step.
  const output = await complete(buildCriticPrompt(input));
  return parseCriticOutput(output, input.excerpts, tau, input.answer);
}

/** Binds the model call; this is what the pipeline's `critique` dependency expects. */
export function makeCritic(
  complete: (prompt: string) => Promise<string>,
  tau: number = CRITIC_ACCEPT_THRESHOLD
): CritiqueFn {
  return (input) => critiqueAnswer(input, complete, tau);
}

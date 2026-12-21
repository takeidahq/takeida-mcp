// GENERATED from the shared tool definitions; do not edit.

/* What a poll and an event say, inside their sealed text.
 *
 * The server keeps a poll's SHAPE and an event's TIMES in the clear — it
 * counts votes by option index and reminds by the clock — and the WORDS in the
 * message's encrypted text, which it never reads. So the shape of those words
 * is an agreement between clients, and this is the web app's
 * (`webapp/src/lib/poll-content.ts`, `event-content.ts`), mirrored exactly: a
 * small versioned JSON object written, anything read. A poll or an event this
 * adapter sends therefore draws in the web app as one made there.
 */

export interface PollContent {
  question: string;
  options: string[];
}

export interface EventContent {
  title: string;
  description: string | null;
  location: string | null;
}

export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 100;
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 12;
export const EVENT_TITLE_MAX = 100;
export const EVENT_DESCRIPTION_MAX = 1000;
export const EVENT_LOCATION_MAX = 200;

/// The text to seal for a poll.
export function encodePollContent(content: PollContent): string {
  return JSON.stringify({
    t: 'takeida.poll',
    v: 1,
    question: content.question.trim(),
    options: content.options.map((o) => o.trim()),
  });
}

/// The text to seal for an event.
export function encodeEventContent(content: EventContent): string {
  return JSON.stringify({
    t: 'takeida.event',
    v: 1,
    title: content.title.trim(),
    ...(content.description?.trim() ? { description: content.description.trim() } : {}),
    ...(content.location?.trim() ? { location: content.location.trim() } : {}),
  });
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function asObject(raw: string): Record<string, unknown> | null {
  if (!raw.startsWith('{')) return null;
  try {
    const json: unknown = JSON.parse(raw);
    return typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/// A poll's words from its opened text, fitted to the `optionCount` the server
/// counts by: a missing option is named by its number, never dropped, because
/// a vote is cast by index.
export function parsePollContent(opened: string | null, optionCount: number): PollContent | null {
  const raw = opened?.trim();
  if (!raw) return null;
  let question: string | null = null;
  let options: string[] = [];
  const o = asObject(raw);
  if (o) {
    question = text(o.question);
    if (Array.isArray(o.options)) options = o.options.map((x) => text(x) ?? '');
  }
  if (question === null) {
    const [first = '', ...rest] = raw.split(/\r?\n/).map((l) => l.trim());
    question = first || raw;
    options = rest.filter(Boolean).map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, ''));
  }
  const fitted = Array.from({ length: Math.max(0, optionCount) }, (_, i) => options[i] || `Option ${i + 1}`);
  return { question, options: fitted };
}

/// An event's words from its opened text. Plain text another client wrote is
/// read as a title and a description, never refused.
export function parseEventContent(opened: string | null): EventContent | null {
  const raw = opened?.trim();
  if (!raw) return null;
  const o = asObject(raw);
  if (o) {
    const title = text(o.title);
    if (title) return { title, description: text(o.description), location: text(o.location) };
  }
  const [first = '', ...rest] = raw.split(/\r?\n/);
  const parts = first
    .split(' | ')
    .map((p) => p.trim())
    .filter(Boolean);
  if (rest.length === 0 && parts.length > 1) {
    return { title: parts[0] ?? raw, location: parts[1] ?? null, description: parts.slice(2).join(' · ') || null };
  }
  return { title: first.trim() || raw, description: text(rest.join('\n')), location: null };
}

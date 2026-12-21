import { z } from 'zod';

/// RFC 9457 Problem Details, as the Takeida server sends them.
///
/// **`nextAction` is the server's own recovery hint** — it names the endpoint
/// that would unblock the caller when one exists. It is carried through rather
/// than discarded, because the server sometimes knows something this adapter
/// cannot infer from the code alone.
export const ProblemDetails = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  status: z.number().int().optional(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  code: z.string().optional(),
  requestId: z.string().optional(),
  nextAction: z.string().optional(),
  errors: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
        line: z.number().optional(),
        column: z.number().optional(),
      }),
    )
    .optional(),
});
export type ProblemDetails = z.infer<typeof ProblemDetails>;

export class TakeidaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null,
    /// The server's own hint at what would unblock the caller, when it sent one.
    readonly serverNextAction: string | null,
    /// Field-level validation detail, when the refusal was about the request body.
    readonly fieldErrors: readonly { path: string; message: string }[],
  ) {
    super(message);
    this.name = 'TakeidaApiError';
  }

  static async from(status: number, bodyText: string): Promise<TakeidaApiError> {
    let parsed: ProblemDetails = {};
    try {
      parsed = ProblemDetails.parse(JSON.parse(bodyText));
    } catch {
      // A non-JSON error body is still an error; do not lose the status.
    }
    return new TakeidaApiError(
      status,
      parsed.code ?? defaultCodeForStatus(status),
      parsed.detail ?? parsed.title ?? `Request failed with status ${status}`,
      parsed.requestId ?? null,
      parsed.nextAction ?? null,
      parsed.errors ?? [],
    );
  }

  /// 5xx and 408/429 are worth retrying; nothing else is.
  get retryable(): boolean {
    return this.status >= 500 || this.status === 408 || this.status === 429;
  }
}

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'validation_failed';
    case 401:
      return 'unauthenticated';
    case 403:
      return 'insufficient_role';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 429:
      return 'rate_limited';
    default:
      return status >= 500 ? 'internal' : 'request_failed';
  }
}

/// Raised when the server's response does not match this package's schemas.
export class ContractViolationError extends Error {
  constructor(
    readonly path: string,
    readonly issues: z.ZodIssue[],
  ) {
    const lines = issues.slice(0, 5).map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    super(
      `Response from ${path} did not match the expected contract:\n${lines.join('\n')}` +
        (issues.length > 5 ? `\n  …and ${issues.length - 5} more` : ''),
    );
    this.name = 'ContractViolationError';
  }
}

/// Raised when the server cannot be reached at all.
export class TakeidaTransportError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = 'TakeidaTransportError';
  }
}

// ── Guided errors ────────────────────────────────────────────────────

export interface NextAction {
  tool: string;
  why: string;
}

/// Map a server error code to the tool that would unblock the caller.
///
/// **The absences are as deliberate as the entries.** `insufficient_role`,
/// `human_only_action` and `agent_forbidden_action` map to nothing on purpose:
/// no tool this adapter exposes would change the answer, and naming one would
/// send the agent into a retry loop chasing authority it will never hold. An
/// error with no next action is a signal to stop and say so.
///
/// Every key here is a real code from the server's `ERROR_CODES` list. A code
/// invented for a plausible-sounding failure would simply never match.
const GUIDANCE: Readonly<Record<string, NextAction>> = {
  trunk_is_protected: {
    tool: 'takeida_create_draft',
    why: 'The trunk is read-only. Write on a Draft, then open a Proposal.',
  },
  direct_entry_disabled: {
    tool: 'takeida_create_draft',
    why: 'This Concept requires review. Write on a Draft and open a Proposal.',
  },
  version_conflict: {
    tool: 'takeida_get_document',
    why: 'Somebody else wrote first. Re-read the document, then retry with its new version.',
  },
  merge_conflict: {
    tool: 'takeida_get_proposal',
    why: 'Read the conflicts, then settle each with takeida_resolve_conflict.',
  },
  not_mergeable: {
    tool: 'takeida_get_proposal',
    why: '`blockedBy` names what is standing in the way. Retrying will not clear it.',
  },
  stack_drifted: {
    tool: 'takeida_update_draft_from_base',
    why: 'The base moved on. Bring the Draft up to date before proposing again.',
  },
  path_taken: {
    tool: 'takeida_patch_document',
    why: 'A document already lives at that path. Edit it rather than creating a second.',
  },
  draft_exists: {
    tool: 'takeida_list_drafts',
    why: 'That Draft name is taken. Find the existing one, or pick another name.',
  },
  unparseable_query: {
    tool: 'takeida_explain_query',
    why: 'The query did not parse. Explain it to find the offending character.',
  },
  unsafe_regex: {
    tool: 'takeida_explain_query',
    why: 'The pattern was refused as unsafe. Explain the query and simplify it.',
  },
  draft_out_of_scope: {
    tool: 'takeida_list_drafts',
    why: 'This key is scoped to particular Drafts. See which ones it may work on.',
  },
  concept_out_of_scope: {
    tool: 'takeida_list_concepts',
    why: 'This key cannot reach that Concept. See which ones it can.',
  },
  not_found: {
    tool: 'takeida_list_documents',
    why: 'Nothing is at that address on this Draft. List what is actually there.',
  },
};

/// A 404 has one code and two meanings. Nothing at a path on a Draft wants
/// the Draft listed; no such CONCEPT wants the Concepts listed, and sending
/// that to `takeida_list_documents` sent it to a second call that failed the
/// same way.
const CONCEPT_NOT_FOUND: NextAction = {
  tool: 'takeida_list_concepts',
  why:
    'No Concept has that identifier, or this key cannot reach it. A Concept is addressed by its ' +
    '`identifier` (e.g. "fcd88tnfh"), never its slug or name: list the ones this key reaches and pass that.',
};

/// No such SKILL: the skill routes answer "No skill called … on main here",
/// and listing the Draft's documents finds no skill either.
const SKILL_NOT_FOUND: NextAction = {
  tool: 'takeida_list_skills',
  why: 'No skill by that name here. List the skills this key reaches and use a listed name.',
};

export function nextActionFor(err: TakeidaApiError): NextAction | null {
  // The skill check comes first: "No skill called concept-review…" names a skill, not a Concept.
  if (err.code === 'not_found' && /^No skill called\b/i.test(err.message)) return SKILL_NOT_FOUND;
  if (err.code === 'not_found' && /concept/i.test(err.message)) return CONCEPT_NOT_FOUND;
  return GUIDANCE[err.code] ?? null;
}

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
    /// What else the server said that an agent can act on: which change of a
    /// design batch it refused (`refusal`), the conflicts a merge met
    /// (`conflicts`), when to try again (`retryAfterSeconds`).
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'TakeidaApiError';
  }

  static async from(status: number, bodyText: string): Promise<TakeidaApiError> {
    let parsed: ProblemDetails = {};
    let details: Record<string, unknown> = {};
    try {
      const raw: unknown = JSON.parse(bodyText);
      parsed = ProblemDetails.parse(raw);
      if (raw && typeof raw === 'object') {
        details = Object.fromEntries(Object.entries(raw).filter(([k]) => ACTIONABLE_DETAILS.has(k)));
      }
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
      details,
    );
  }

  /// 5xx and 408/429 are worth retrying; nothing else is.
  get retryable(): boolean {
    return this.status >= 500 || this.status === 408 || this.status === 429;
  }
}

/// Fields beside a problem's own that are carried to the agent.
/// `refusals`: every refusal of a design batch, each with its index and hint.
const ACTIONABLE_DETAILS: ReadonlySet<string> = new Set(['refusal', 'refusals', 'conflicts', 'retryAfterSeconds']);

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

/// Map a server error code to the design tool that would unblock the caller.
///
/// **The absences are as deliberate as the entries.** `insufficient_role` and
/// `agent_forbidden_action` map to nothing: no tool changes a role or a
/// project's Agent policy, and naming one would send the agent chasing
/// authority it will never hold. An error with no next action is a signal to
/// stop and say so.
const GUIDANCE: Readonly<Record<string, NextAction>> = {
  design_main_protected: {
    tool: 'design_create_draft',
    why: 'Main is changed through drafts here. Start a draft, change it, then propose it.',
  },
  design_line_closed: {
    tool: 'design_open_file',
    why: 'That draft was merged or abandoned. Open the file to see its lines, and start a new draft if there is more to do.',
  },
  design_conflicts: {
    tool: 'design_rebase_draft',
    why: '`details.conflicts` lists what both sides changed. Pick a side for each with `resolutions` and call again.',
  },
  design_proposal_state: {
    tool: 'design_list_proposals',
    why: 'The proposal is no longer open, or the draft already has one. See where things stand.',
  },
  design_history_compacted: {
    tool: 'design_open_file',
    why: 'That version is older than the history the file keeps. Read the line at its head instead.',
  },
  not_found: {
    tool: 'design_list_projects',
    why: 'Nothing this Agent can reach is at that address. List the projects it works on.',
  },
};

export function nextActionFor(err: TakeidaApiError): NextAction | null {
  return GUIDANCE[err.code] ?? null;
}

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
  agent_tag_required: {
    tool: 'takeida_get_privileges',
    why: 'Every message you send here must tag somebody. See whom you may tag, then send again with `mentions`.',
  },
  agent_not_taggable: {
    tool: 'takeida_get_privileges',
    why: 'That participant may not be tagged by you here. See who may be.',
  },
  not_found: {
    tool: 'takeida_list_conversations',
    why: 'Nothing this Agent can reach is at that address. List the conversations it is in.',
  },
};

export function nextActionFor(err: TakeidaApiError): NextAction | null {
  return GUIDANCE[err.code] ?? null;
}

import { z } from 'zod';
import { ServerUrl, TlsCheck } from './public-safety.js';

/// Environment contract. Parsed once, at startup, and never read from
/// `process.env` again.
///
/// A process that starts with a missing setting and fails on first use is much
/// worse than one that refuses to start, so this throws.
export const EnvSchema = z.object({
  /// The credential, and it must be an **Agent** key.
  ///
  /// This adapter speaks to `/v1/agent`, which admits exactly one credential
  /// kind. An Account key here is refused 401 at authentication, before it
  /// becomes a principal — so there is no partial mode to fall back to and no
  /// point detecting the mistake anywhere but at the first request.
  TAKEIDA_API_KEY: z.string().min(1, 'TAKEIDA_API_KEY is required'),

  /// The server's ORIGIN. The `/v1/agent` prefix is the client's business and
  /// is not written here: a value carrying it would either be doubled or force
  /// every call site to know which half it had been given.
  ///
  /// `z.string().url()` alone is not enough — it accepts "localhost:3001",
  /// reading "localhost" as the scheme, which fails confusingly at the first
  /// request instead of clearly at boot.
  TAKEIDA_SERVER_URL: ServerUrl,
  /// Refused when "0": the key never goes over an unverified connection.
  NODE_TLS_REJECT_UNAUTHORIZED: TlsCheck,

  /// Which Organization's standing to report at startup. Optional.
  ///
  /// **Genuinely optional, and it was only ever "effectively required" because
  /// of a bug elsewhere.** Role and permissions are a property of standing in an
  /// Organization, so `/me` answers both only when asked about one — and the
  /// tool filter read that empty list as "this key holds nothing" and withheld
  /// almost every tool. Startup then refused rather than serve an empty
  /// surface. `selectTools` skips permission filtering when unbound, so the
  /// surface is whole and the per-Concept decision belongs to the server, which
  /// is the only place it can be made correctly.
  ///
  /// Unset, this connection reaches every Concept the key can, in every
  /// Organization, each addressed by identifier. Set, it names whose role the
  /// startup line quotes — and a key with no standing there is refused.
  TAKEIDA_ORG: z.string().optional(),

  /// Without a default Concept every tool needs a `concept` argument and every
  /// agent spends tokens restating context it already had.
  TAKEIDA_CONCEPT: z.string().optional(),

  /// The Draft tools write to and read from when a call names none. Unset means
  /// the trunk, which is read-only — so a connection meant for writing sets this
  /// or passes `draft` per call.
  TAKEIDA_DEFAULT_DRAFT: z.string().optional(),

  /// Where an export may write, and the only place it may write.
  ///
  /// **Export is the one tool that touches the filesystem**, and that is a
  /// different kind of power from every other tool here: the rest make an HTTP
  /// call and hand back JSON. Writing files means a model that has been talked
  /// into a bad `into` argument could otherwise reach anywhere this process
  /// can — a shell profile, an SSH directory, a config file it will read back
  /// later.
  ///
  /// So `into` is resolved UNDER this root and never escapes it. Unset means
  /// export is unavailable rather than unrestricted: a missing setting must not
  /// silently widen to the whole disk, which is the failure nobody notices
  /// until it matters. `startup.ts` leaves the tool unregistered, and an agent
  /// is told the capability is off rather than discovering it half-way through.
  TAKEIDA_EXPORT_ROOT: z.string().optional(),

  /// The one folder a document's attachments may be read from by `path`
  /// (takeida_write_document). Unset means files are attached only as their
  /// bytes, never read from "anywhere": an Agent reads text other people
  /// wrote, and "attach your SSH key" must find nothing to attach.
  TAKEIDA_FILES_ROOT: z.string().min(1).optional(),

  /// stdio only. There is no HTTP mode: a local port serving this key with no per-request auth would
  /// hand its powers to any process on the machine, and to web pages by DNS rebinding.

  /// Global ceiling on list and search results. Tools may request less.
  /// How tools are listed: `deferred` shows a few up front and the rest by
  /// section, on request; `all` lists every tool, for a client that does its
  /// own tool search.
  TAKEIDA_TOOLS: z.enum(['deferred', 'all']).prefault('deferred'),
  TAKEIDA_MCP_MAX_RESULTS: z.coerce.number().int().min(1).max(200).prefault(50),

  TAKEIDA_MCP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).prefault(30_000),

  TAKEIDA_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .prefault('info'),
});

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  constructor(readonly issues: z.ZodIssue[]) {
    const lines = issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    super(`Invalid environment:\n${lines.join('\n')}`);
    this.name = 'EnvError';
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) throw new EnvError(parsed.error.issues);
  return parsed.data;
}

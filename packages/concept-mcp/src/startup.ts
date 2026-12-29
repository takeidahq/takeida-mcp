import { TakeidaClient } from './client/TakeidaClient.js';
import { TakeidaApiError, TakeidaTransportError, ContractViolationError } from './client/errors.js';
import type { Env } from './env.js';
import type { Logger } from './logger.js';
import { Me, type Principal, featuresOn } from './schemas/identity.js';

export class StartupError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = 'StartupError';
  }
}

/// Resolve the calling principal from the API key.
///
/// This is the most consequential call in the process. A server that starts with
/// an unknown role is worse than one that is not running, so every failure here
/// is fatal and explained — never a retry loop, never a degraded mode, never an
/// assumed role.
///
/// **Asked WITH `?org=`, and that is not optional.** `/me` reports permissions
/// only for a named Organization, because standing is a property of one. Without
/// the parameter the answer is an identity with an empty permission list, every
/// tool would be filtered out, and the adapter would start successfully and be
/// useless — the failure mode this whole function exists to prevent.
export async function resolvePrincipal(
  client: TakeidaClient,
  /// Which Organization's standing to report at startup, or `undefined` to run
  /// unbound.
  ///
  /// **Unbound is the normal case, not a degraded one.** A key reaches Concepts
  /// across any number of Organizations, and every Concept interaction names an
  /// identifier that binds its own tenancy per request.
  org: string | undefined,
  logger: Logger,
): Promise<Principal> {
  let me: Me;
  try {
    me = await client.get('/me', Me, org === undefined ? {} : { query: { org } });
  } catch (err) {
    throw explain(err, org);
  }

  // Both checks below are about standing IN A NAMED Organization, so they only
  // apply when one was named. Unbound, `/me` reports no organization and no
  // role by design — that is the server saying "you did not ask about anywhere
  // in particular", not "you have no access". Treating it as a refusal is what
  // made the slug feel mandatory.
  if (org !== undefined) {
    if (me.organization === null || me.role === null) {
      throw new StartupError(
        `This key has no standing in the Organization "${org}".`,
        'Check TAKEIDA_ORG names an Organization this Agent belongs to. An Agent reaches ' +
          'an Organization either by being a member of it or by its owner being one with ' +
          'agent use enabled. You can also unset TAKEIDA_ORG entirely and reach every ' +
          'Concept this key can, across all of them.',
      );
    }

    if (me.permissions.length === 0) {
      throw new StartupError(
        `This key holds no permissions in "${org}", so no tool would work.`,
        'The Agent authenticated but was granted nothing. Check its admission to the ' +
          'Organization and the Concept access it was given.',
      );
    }
  }

  logger.debug(
    { org: org ?? null, permissions: me.permissions.length },
    'principal resolved',
  );

  return {
    type: me.principal.type,
    id: me.principal.id,
    name: me.principal.name,
    ...(me.agent?.id !== undefined ? { agentId: me.agent.id } : {}),
    role: me.role,
    permissions: me.permissions,
    organization: me.organization,
    features: featuresOn(me),
    ...(me.agent?.maxFileBytes !== undefined ? { maxFileBytes: me.agent.maxFileBytes } : {}),
  };
}

function explain(err: unknown, org: string | undefined): StartupError {
  if (err instanceof TakeidaApiError) {
    if (err.status === 401) {
      return new StartupError(
        'The Takeida server rejected this API key on the Agent surface.',
        'TAKEIDA_API_KEY must be an AGENT key. This adapter talks to /v1/agent, which ' +
          'admits no other kind — an Account key is refused here even when it is valid ' +
          'elsewhere. Check also that the key is not revoked, expired, or from another ' +
          'environment.',
      );
    }
    if (err.status === 403) {
      return new StartupError(
        'This API key was accepted but has no access.',
        'Check that the Agent is still admitted and that its owner has not been suspended.',
      );
    }
    if (err.status === 404) {
      return new StartupError(
        `No Organization "${org}" is visible to this key.`,
        'Check TAKEIDA_ORG. A slug that exists but which this Agent has no standing in ' +
          'answers 404 rather than 403, so the two cases look the same from here.',
      );
    }
    return new StartupError(
      `The Takeida server returned ${err.status} for /me: ${err.message}`,
      err.requestId
        ? `Quote request id ${err.requestId} when reporting this.`
        : 'Check the server logs.',
    );
  }

  if (err instanceof TakeidaTransportError) {
    return new StartupError(
      err.message,
      'Check TAKEIDA_SERVER_URL, that the server is running, and that this process can reach it.',
    );
  }

  if (err instanceof ContractViolationError) {
    return new StartupError(
      'The Takeida server responded to /me with an unexpected shape.',
      'This adapter and the server are out of step. Check that both are on compatible versions.',
    );
  }

  return new StartupError(
    err instanceof Error ? err.message : String(err),
    'Unexpected failure while resolving the API key.',
  );
}

export interface StartupResult {
  principal: Principal;
  client: TakeidaClient;
}

export async function startup(env: Env, logger: Logger): Promise<StartupResult> {
  // **`TAKEIDA_ORG` is optional, and demanding it was a bug here rather than a
  // rule of the product.**
  //
  // The refusal this replaces was self-justifying: "without it the key resolves
  // to an identity with no authority and every tool would be withheld". The
  // second half was true and the first half was not. Permissions come back
  // empty because standing is a property of an Organization and none was named
  // — not because the key holds none. `selectTools` then filtered on that empty
  // list, and the tool surface collapsed. That is a bug in the filter, fixed
  // there, and it was the only thing this check was protecting against.
  //
  // A key reaches Concepts across any number of Organizations, each addressed
  // by identifier and binding its own tenancy per request. Naming one here
  // chooses whose role the startup line reports, and nothing else.
  const client = new TakeidaClient({
    baseUrl: env.TAKEIDA_SERVER_URL,
    apiKey: env.TAKEIDA_API_KEY,
    logger,
    timeoutMs: env.TAKEIDA_MCP_REQUEST_TIMEOUT_MS,
  });

  const principal = await resolvePrincipal(client, env.TAKEIDA_ORG, logger);

  return { principal, client };
}

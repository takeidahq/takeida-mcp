import { TakeidaClient, type FetchLike } from './client/TakeidaClient.js';
import { TakeidaApiError, TakeidaTransportError, ContractViolationError } from './client/errors.js';
import type { Env } from './env.js';
import type { Logger } from './logger.js';
import { Me, type Principal, featuresOn } from './schemas/identity.js';

/// A startup failure the operator can act on: what went wrong, and what to check.
export class StartupError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = 'StartupError';
  }
}

export interface StartupResult {
  principal: Principal;
  client: TakeidaClient;
}

/// Find out who the key is before offering a single tool. A process running
/// with an unknown identity is worse than one that is not running.
export async function startup(env: Env, logger: Logger, fetchImpl?: FetchLike): Promise<StartupResult> {
  const client = new TakeidaClient({
    baseUrl: env.TAKEIDA_SERVER_URL,
    apiKey: env.TAKEIDA_API_KEY,
    logger,
    timeoutMs: env.TAKEIDA_MCP_REQUEST_TIMEOUT_MS,
    ...(fetchImpl ? { fetchImpl } : {}),
  });

  let me: Me;
  try {
    me = await client.get('/me', Me);
  } catch (err) {
    await client.close();
    throw explain(err, env);
  }

  // The server answers an Agent key as the key itself (`API_KEY`), with the
  // Agent it belongs to in `agent`; a person's own key has no `agent`.
  const isAgent = me.principal.type === 'AGENT' || (me.principal.type === 'API_KEY' && !!me.agent);
  if (!isAgent) {
    await client.close();
    throw new StartupError(
      'This key does not belong to an Agent.',
      'Design tools work on the Agent surface: use an Agent key (tkd_live_…) from the Agent’s page.',
    );
  }

  return {
    client,
    principal: {
      type: me.principal.type,
      id: me.principal.id,
      name: me.principal.name,
      ...(me.agent?.id !== undefined ? { agentId: me.agent.id } : {}),
      role: me.role,
      permissions: me.permissions,
      organization: me.organization,
      features: featuresOn(me),
    },
  };
}

function explain(err: unknown, env: Env): StartupError {
  if (err instanceof TakeidaApiError) {
    if (err.status === 401) {
      return new StartupError(
        'Takeida rejected TAKEIDA_API_KEY on the Agent surface.',
        'It must be an AGENT key — an Account key is refused there even when valid elsewhere. Check also ' +
          'that it is not revoked or from another environment.',
      );
    }
    return new StartupError(
      `Takeida returned ${err.status} (${err.code}) while resolving this key.`,
      err.requestId ? `Quote request id ${err.requestId}.` : 'Check the server logs.',
    );
  }
  if (err instanceof TakeidaTransportError) {
    return new StartupError(`Could not reach the Takeida server at ${env.TAKEIDA_SERVER_URL}.`, 'Check TAKEIDA_SERVER_URL and that the server is up.');
  }
  if (err instanceof ContractViolationError) {
    return new StartupError('The Takeida server answered /me with an unexpected shape.', 'This adapter and the server are out of step.');
  }
  return new StartupError(err instanceof Error ? err.message : String(err), 'Unexpected failure while resolving the key.');
}

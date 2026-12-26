type Environment = Readonly<Record<string, string | undefined>>;

function invalid(name: string): never {
  // Never pass a URL, token or the original URL parser error to startup logging.
  throw new Error(`Invalid or missing Matrix configuration: ${name}`);
}

function required(env: Environment, key: string) {
  const value = env[key];
  return value && value.trim() === value ? value : invalid(key);
}

function flag(env: Environment, key: string) {
  const value = env[key];
  if (value === undefined || value === 'false') return false;
  return value === 'true' ? true : invalid(key);
}

function port(env: Environment, key: string, fallback: number) {
  const value = env[key] ?? String(fallback);
  if (!/^\d+$/.test(value) || +value < 1 || +value > 65535) invalid(key);
  return +value;
}

function endpoint(env: Environment, key: string, protocols: string[]) {
  const value = required(env, key);
  if (!URL.canParse(value)) invalid(key);
  const url = new URL(value);
  if (!url?.hostname || !protocols.includes(url.protocol)) invalid(key);
  return url;
}

// The orchestration process needs no application database or account secret.
export function getMatrixConfig(env: Environment = process.env) {
  const address = required(env, 'TEMPORAL_ADDRESS');
  const namespace = required(env, 'TEMPORAL_NAMESPACE');
  if (
    !/^(?:[a-zA-Z0-9._-]+|\[[a-fA-F0-9:]+\]):\d+$/.test(address) ||
    !URL.canParse('http://' + address) ||
    Number(address.slice(address.lastIndexOf(':') + 1)) === 0
  )
    invalid('TEMPORAL_ADDRESS');
  if (namespace.toLowerCase() === 'default' || /\s/.test(namespace)) invalid('TEMPORAL_NAMESPACE');
  const tls = flag(env, 'TEMPORAL_TLS');
  if (env.TEMPORAL_API_KEY && !tls) invalid('TEMPORAL_TLS');
  return {
    temporal: {
      address,
      namespace,
      ...(tls ? { tls: true } : {}),
      ...(env.TEMPORAL_API_KEY ? { apiKey: env.TEMPORAL_API_KEY } : {}),
    },
    orchestratorPort: port(env, 'ORCHESTRATOR_PORT', 3002),
  };
}

export function getApiConfig(env: Environment = process.env) {
  endpoint(env, 'DATABASE_URL', ['postgresql:', 'postgres:']);
  endpoint(env, 'REDIS_URL', ['redis:', 'rediss:']);
  required(env, 'JWT_SECRET');
  const frontend = endpoint(env, 'FRONTEND_URL', ['http:', 'https:']);
  if (
    frontend.username ||
    frontend.password ||
    frontend.pathname !== '/' ||
    frontend.search ||
    frontend.hash
  )
    invalid('FRONTEND_URL');
  const secure = !flag(env, 'NOT_SECURED');
  if (secure && frontend.protocol !== 'https:') invalid('FRONTEND_URL');
  return {
    port: port(env, 'PORT', 3000),
    origin: frontend.origin,
    secure,
    redisUrl: env.REDIS_URL!,
  };
}

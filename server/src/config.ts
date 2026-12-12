// Server configuration from environment variables (secrets never leave the server).

export interface ServerConfig {
  port: number;
  dbPath: string;
  /** Public base URL of this server (Stripe return URLs). */
  publicUrl: string;
  adminToken: string;
  anthropic: { baseURL: string; apiKey?: string; authToken?: string };
  deepl: { apiKey: string; endpoint?: string };
  stripe: {
    secretKey: string;
    webhookSecret: string;
    prices: { standard: string; premium: string };
    /** Customer Portal configuration made by server/deploy/setup.ts (unset = the account's default). */
    portalConfiguration?: string;
  };
  mail: { smtpUrl?: string; resendApiKey?: string; from: string };
  /** Dev/test: keep sent emails in memory (GET /dev/outbox) instead of sending them. */
  devOutbox: boolean;
  /** Folder with the built website (scripts/build-web.mjs), served at /. Unset = API only. */
  siteDir?: string;
  /** Reverse proxies in front of the server that append to X-Forwarded-For (Cloud Run: 1). 0 = use the socket address. */
  trustProxyHops: number;
}

function proxyHops(value: string | undefined): number {
  const n = Number(value ?? 0);
  if (!Number.isInteger(n) || n < 0) throw new Error(`TRUST_PROXY_HOPS must be a non-negative integer, got "${value}"`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  return {
    port: Number(env.PORT ?? 8080),
    dbPath: env.DB_PATH ?? 'app.db',
    publicUrl: (env.PUBLIC_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
    adminToken: env.ADMIN_TOKEN ?? '',
    anthropic: {
      baseURL: (env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/+$/, ''),
      apiKey: env.ANTHROPIC_API_KEY || undefined,
      authToken: env.ANTHROPIC_AUTH_TOKEN || undefined,
    },
    deepl: { apiKey: env.DEEPL_API_KEY ?? '', endpoint: env.DEEPL_ENDPOINT || undefined },
    stripe: {
      secretKey: env.STRIPE_SECRET_KEY ?? '',
      webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
      prices: { standard: env.STRIPE_PRICE_STANDARD ?? '', premium: env.STRIPE_PRICE_PREMIUM ?? '' },
      portalConfiguration: env.STRIPE_PORTAL_CONFIGURATION || undefined,
    },
    mail: { smtpUrl: env.SMTP_URL || undefined, resendApiKey: env.RESEND_API_KEY || undefined, from: env.MAIL_FROM ?? 'Translucent <login@example.com>' },
    devOutbox: env.DEV_OUTBOX === '1',
    trustProxyHops: proxyHops(env.TRUST_PROXY_HOPS),
    siteDir: env.SITE_DIR || undefined,
  };
}

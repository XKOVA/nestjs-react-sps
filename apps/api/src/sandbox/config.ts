import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { z } from 'zod';
import { memberProviderIdSchema } from '@starter/contracts';

const httpsUrl = z
  .url()
  .refine((value) => new URL(value).protocol === 'https:');
const providerSchema = z
  .object({
    /** `auth0`, `cognito`, or `oidc` for any other OpenID Connect provider. */
    id: memberProviderIdSchema,
    /** Server-owned routing choice; omitted keeps the separate action callback. */
    actionCallbackMode: z.enum(['dedicated', 'shared-login']).optional(),
    /** Optional exact Auth0 database connection used only for fresh actions. */
    actionConnection: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    issuer: httpsUrl,
    providerNamespace: z.string().min(1).max(512),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    jwksUri: httpsUrl,
    applicationId: z.uuid(),
    publishableKey: z.string().min(20),
    apiKey: z.string().startsWith('xkv_test_'),
    applicationConfigVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    ({ id, actionConnection }) =>
      id === 'auth0' || actionConnection === undefined,
    'An action connection is supported only for Auth0',
  );
const providersSchema = z
  .array(providerSchema)
  .min(1)
  .max(3)
  .refine(
    (providers) =>
      new Set(providers.map((provider) => provider.id)).size ===
      providers.length,
    'Provider IDs must be unique',
  );
const environmentSchema = z.object({
  DATABASE_URL: z.string().min(1),
  OIDC_CONFIG_FILE: z.string().min(1),
  RECORD_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/),
  CSRF_SECRET: z.string().regex(/^[a-f0-9]{64}$/),
  XKOVA_API_URL: z.string().min(1),
  XKOVA_ALLOWED_API_ORIGINS: z.string().optional(),
  XKOVA_WORKSPACE_ID: z.uuid(),
  XKOVA_WEBHOOK_OBSERVER_API_KEY: z.string().startsWith('xkv_test_').optional(),
  XKOVA_WEBHOOK_TENANT_ID: z.uuid().optional(),
  XKOVA_WEBHOOK_SECRET: z.string().min(20).max(512).optional(),
});
/** The public XKOVA sandbox API origin; the only origin accepted without extra configuration. */
export const DEFAULT_XKOVA_API_ORIGIN = 'https://sandbox-api.xkova.com';

const invalidOrigins =
  'XKOVA_ALLOWED_API_ORIGINS must list exact https:// origins without paths, wildcards or IP addresses';

/**
 * Parses `XKOVA_ALLOWED_API_ORIGINS`, an optional comma-separated list of exact
 * HTTPS origins for another XKOVA installation that your XKOVA contact gives you.
 * Each item must be a bare origin: no path, trailing slash, query, credentials,
 * wildcard or IP-address host. Empty or whitespace-only input yields no extra origins.
 *
 * @param value Raw environment value.
 * @returns The validated origins, in input order.
 * @throws Error naming the variable (never echoing the value) when any item is invalid.
 * @example parseAllowedApiOrigins('https://api.example.test') // ['https://api.example.test']
 */
export function parseAllowedApiOrigins(value: string | undefined): string[] {
  if (value === undefined || value.trim() === '') return [];
  return value.split(',').map((raw) => {
    const item = raw.trim();
    let url: URL;
    try {
      if (!item || item.includes('*')) throw new Error();
      url = new URL(item);
    } catch {
      throw new Error(invalidOrigins);
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (
      url.protocol !== 'https:' ||
      url.origin !== item ||
      url.username ||
      url.password ||
      isIP(host) !== 0
    )
      throw new Error(invalidOrigins);
    return item;
  });
}

export type SandboxProvider = z.infer<typeof providerSchema>;
export interface SandboxSettings {
  origin: string;
  starter: string;
  databaseUrl: string;
  encryptionKey: Buffer;
  csrfSecret: Buffer;
  /** Exact XKOVA API origin from the built-in or explicitly configured allowlist. */
  apiUrl: string;
  workspaceId: string;
  providers: SandboxProvider[];
  webhookSecret?: string;
  webhookObserverApiKey?: string;
  webhookTenantId?: string;
}

/** Loads confidential server-only configuration, rejecting production endpoints and unvalidated provider selectors. */
export async function loadSandboxSettings(
  env: NodeJS.ProcessEnv,
  origin: string,
  starter: string,
): Promise<SandboxSettings> {
  const config = environmentSchema.safeParse(env);
  if (!config.success)
    throw new Error(
      'Incomplete sandbox backend configuration; see docs/live-integration.md',
    );
  const allowedOrigins = [
    DEFAULT_XKOVA_API_ORIGIN,
    ...parseAllowedApiOrigins(config.data.XKOVA_ALLOWED_API_ORIGINS),
  ];
  if (!allowedOrigins.includes(config.data.XKOVA_API_URL))
    throw new Error(
      'Incomplete sandbox backend configuration; see docs/live-integration.md',
    );
  let providers: SandboxProvider[];
  try {
    providers = providersSchema.parse(
      JSON.parse(await readFile(config.data.OIDC_CONFIG_FILE, 'utf8')),
    );
  } catch {
    throw new Error('Invalid private provider configuration file');
  }
  if (
    Boolean(config.data.XKOVA_WEBHOOK_SECRET) !==
      Boolean(config.data.XKOVA_WEBHOOK_OBSERVER_API_KEY) ||
    Boolean(config.data.XKOVA_WEBHOOK_SECRET) !==
      Boolean(config.data.XKOVA_WEBHOOK_TENANT_ID)
  )
    throw new Error(
      'Webhook secret, separate observer key and exact tenant must be configured together',
    );
  return {
    origin,
    starter,
    databaseUrl: config.data.DATABASE_URL,
    apiUrl: config.data.XKOVA_API_URL,
    workspaceId: config.data.XKOVA_WORKSPACE_ID,
    webhookSecret: config.data.XKOVA_WEBHOOK_SECRET,
    webhookObserverApiKey: config.data.XKOVA_WEBHOOK_OBSERVER_API_KEY,
    webhookTenantId: config.data.XKOVA_WEBHOOK_TENANT_ID,
    encryptionKey: Buffer.from(config.data.RECORD_ENCRYPTION_KEY, 'hex'),
    csrfSecret: Buffer.from(config.data.CSRF_SECRET, 'hex'),
    providers,
  };
}

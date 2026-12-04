import { describe, expect, it } from 'vitest';
import { runtimeSchema } from '@starter/contracts';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadSandboxSettings,
  parseAllowedApiOrigins,
} from '../../apps/api/src/sandbox/config.js';

describe('sandbox server configuration boundary (not live acceptance)', () => {
  const provider = {
    id: 'auth0',
    issuer: 'https://provider.example/',
    providerNamespace: 'oidc:https://provider.example/',
    clientId: 'fixture-client',
    clientSecret: 'fixture-only-client-secret',
    jwksUri: 'https://provider.example/jwks',
    applicationId: '7e6b13d8-a153-48d6-a7ea-a8ade7781305',
    publishableKey: 'xkova_pk_sandbox_fixture_only',
    apiKey: 'xkv_test_fixture_only',
    applicationConfigVersion: 3,
  };
  async function withFile(
    value: unknown,
    work: (env: NodeJS.ProcessEnv) => Promise<void>,
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'xkova-sandbox-config-'));
    try {
      const file = join(dir, 'providers.json');
      await writeFile(file, JSON.stringify(value), { mode: 0o600 });
      await work({
        OIDC_CONFIG_FILE: file,
        DATABASE_URL: 'postgresql://fixture-only',
        RECORD_ENCRYPTION_KEY: 'a'.repeat(64),
        CSRF_SECRET: 'b'.repeat(64),
        XKOVA_API_URL: 'https://sandbox-api.xkova.com',
        XKOVA_WORKSPACE_ID: 'a7d873f8-f290-47ea-b193-955656651dc5',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  it('loads one pinned provider without making upstream requests', () =>
    withFile([provider], async (env) => {
      const config = await loadSandboxSettings(
        env,
        'https://localhost:5443',
        'sps',
      );
      expect(config.providers[0]?.applicationConfigVersion).toBe(3);
      expect(config.encryptionKey.byteLength).toBe(32);
    }));
  it('accepts a generic oidc slot alongside auth0 and cognito, and still rejects unknown or duplicate IDs', async () => {
    const three = [
      provider,
      { ...provider, id: 'cognito' },
      { ...provider, id: 'oidc' },
    ];
    await withFile(three, async (env) => {
      const config = await loadSandboxSettings(
        env,
        'https://localhost:5443',
        'sps',
      );
      expect(config.providers.map((entry) => entry.id)).toEqual([
        'auth0',
        'cognito',
        'oidc',
      ]);
    });
    for (const bad of [
      [{ ...provider, id: 'okta' }],
      [
        { ...provider, id: 'oidc' },
        { ...provider, id: 'oidc' },
      ],
      [{ ...provider, id: 'oidc', actionConnection: 'fixture-connection' }],
      [...three, { ...provider, id: 'oidc' }],
    ])
      await withFile(bad, (env) =>
        expect(
          loadSandboxSettings(env, 'https://localhost:5443', 'sps'),
        ).rejects.toThrow('Invalid private provider configuration file'),
      );
    expect(
      runtimeSchema.safeParse({
        mode: 'sandbox',
        starter: 'sps',
        providers: ['oidc'],
        identity: 'member',
        apiOrigin: 'https://sandbox-api.xkova.com',
        workspaceId: 'a7d873f8-f290-47ea-b193-955656651dc5',
        staffIntegration: 'unavailable-public-contract',
        realSigning: 'not-certified',
      }).success,
    ).toBe(true);
  });
  it('accepts another installation origin only when it is explicitly allowlisted', () =>
    withFile([provider], async (env) => {
      const apiUrl = 'https://api.example.test';
      await expect(
        loadSandboxSettings(
          { ...env, XKOVA_API_URL: apiUrl },
          'https://localhost:5443',
          'sps',
        ),
      ).rejects.toThrow('Incomplete sandbox backend configuration');
      const allowed = {
        ...env,
        XKOVA_API_URL: apiUrl,
        XKOVA_ALLOWED_API_ORIGINS: 'https://other.example.test, ' + apiUrl,
      };
      expect(
        (await loadSandboxSettings(allowed, 'https://localhost:5443', 'sps'))
          .apiUrl,
      ).toBe(apiUrl);
      for (const value of [
        apiUrl + '/v1',
        apiUrl + '.evil.example',
        'http://api.example.test',
      ]) {
        await expect(
          loadSandboxSettings(
            { ...allowed, XKOVA_API_URL: value },
            'https://localhost:5443',
            'sps',
          ),
        ).rejects.toThrow('Incomplete sandbox backend configuration');
      }
      await expect(
        loadSandboxSettings(
          { ...allowed, XKOVA_ALLOWED_API_ORIGINS: 'http://api.example.test' },
          'https://localhost:5443',
          'sps',
        ),
      ).rejects.toThrow(/^XKOVA_ALLOWED_API_ORIGINS must list exact/);
    }));
  it('rejects production and duplicate provider selectors with safe errors', () =>
    withFile([provider, provider], async (env) => {
      await expect(
        loadSandboxSettings(env, 'https://localhost:5443', 'sps'),
      ).rejects.toThrow('Invalid private provider configuration');
      await expect(
        loadSandboxSettings(
          { ...env, XKOVA_API_URL: 'https://api.xkova.com' },
          'https://localhost:5443',
          'sps',
        ),
      ).rejects.toThrow('Incomplete sandbox backend configuration');
    }));
  it('rejects a production key without echoing confidential values', () =>
    withFile(
      [{ ...provider, apiKey: 'xkv_live_fixture_only' }],
      async (env) => {
        await expect(
          loadSandboxSettings(env, 'https://localhost:5443', 'sps'),
        ).rejects.toThrow(/^Invalid private provider configuration file$/);
      },
    ));
  it('accepts only the explicit server-side shared callback mode and preserves the omitted dedicated mode', async () => {
    await withFile([provider], async (env) => {
      expect(
        (await loadSandboxSettings(env, 'https://localhost:5443', 'sps'))
          .providers[0]?.actionCallbackMode,
      ).toBeUndefined();
    });
    await withFile(
      [{ ...provider, actionCallbackMode: 'shared-login' }],
      async (env) => {
        expect(
          (await loadSandboxSettings(env, 'https://localhost:5443', 'sps'))
            .providers[0]?.actionCallbackMode,
        ).toBe('shared-login');
      },
    );
    await withFile(
      [{ ...provider, actionCallbackMode: 'https://other.example/callback' }],
      async (env) => {
        await expect(
          loadSandboxSettings(env, 'https://localhost:5443', 'sps'),
        ).rejects.toThrow('Invalid private provider configuration');
      },
    );
  });
  describe('XKOVA_ALLOWED_API_ORIGINS parsing', () => {
    it('accepts exact HTTPS origins and treats unset or blank as none', () => {
      expect(parseAllowedApiOrigins(undefined)).toEqual([]);
      expect(parseAllowedApiOrigins('  ')).toEqual([]);
      expect(
        parseAllowedApiOrigins(
          'https://api.example.test, https://api2.example.test:8443',
        ),
      ).toEqual(['https://api.example.test', 'https://api2.example.test:8443']);
    });
    it.each([
      ['plain HTTP', 'http://api.example.test'],
      ['a path', 'https://api.example.test/v1'],
      ['a trailing slash', 'https://api.example.test/'],
      ['a query', 'https://api.example.test?x=1'],
      ['a wildcard', 'https://*.example.test'],
      ['an IPv4 host', 'https://192.0.2.10'],
      ['an IPv6 host', 'https://[2001:db8::1]'],
      ['credentials', 'https://user:pass@api.example.test'],
      ['an empty item', 'https://api.example.test,,https://b.example.test'],
      ['a trailing comma', 'https://api.example.test,'],
      ['a non-URL', 'api.example.test'],
    ])('rejects %s without echoing the value', (_label, value) => {
      expect(() => parseAllowedApiOrigins(value)).toThrow(
        /^XKOVA_ALLOWED_API_ORIGINS must list exact https:\/\/ origins without paths, wildcards or IP addresses$/,
      );
    });
  });
  it('lets the browser trust the server-validated runtime origin rather than a fixed list', () => {
    const runtime = {
      mode: 'sandbox',
      starter: 'sps',
      providers: ['auth0'],
      identity: 'member',
      apiOrigin: 'https://api.example.test',
      workspaceId: 'a7d873f8-f290-47ea-b193-955656651dc5',
      staffIntegration: 'unavailable-public-contract',
      realSigning: 'not-certified',
    };
    expect(runtimeSchema.safeParse(runtime).success).toBe(true);
    for (const apiOrigin of [
      'http://api.example.test',
      'https://api.example.test/v1',
    ])
      expect(runtimeSchema.safeParse({ ...runtime, apiOrigin }).success).toBe(
        false,
      );
  });
});

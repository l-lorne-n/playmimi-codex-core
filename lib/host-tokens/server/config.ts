type HostTokenOAuthConfig = {
  issuer: string;
  clientId: string;
  redirectUri: string;
  callbackPort: number;
  callbackPath: string;
  scopes: string[];
  originator: string;
};

export type HostTokenServerConfig = {
  oauth: HostTokenOAuthConfig;
};

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function loadHostTokenServerConfig(): HostTokenServerConfig {
  const issuer = readEnv('OPENAI_OAUTH_ISSUER');
  const clientId = readEnv('OPENAI_OAUTH_CLIENT_ID');
  const callbackPort = Number.parseInt(readEnv('OPENAI_OAUTH_CALLBACK_PORT') ?? '1455', 10);
  const callbackPath = normalizeCallbackPath(readEnv('OPENAI_OAUTH_CALLBACK_PATH') ?? '/auth/callback');
  const redirectUri = readEnv('OPENAI_OAUTH_REDIRECT_URI')
    ?? new URL(callbackPath, `http://localhost:${callbackPort}`).toString();
  const scopes = (readEnv('OPENAI_OAUTH_SCOPES') ?? 'openid profile email offline_access').split(/\s+/).filter(Boolean);
  const originator = readEnv('OPENAI_OAUTH_ORIGINATOR') ?? 'opencode';

  if (!issuer || !clientId) {
    throw new Error('OPENAI_OAUTH_ISSUER and OPENAI_OAUTH_CLIENT_ID are required for the host token service.');
  }

  return {
    oauth: {
      issuer,
      clientId,
      redirectUri,
      callbackPort,
      callbackPath,
      scopes,
      originator,
    },
  };
}

function normalizeCallbackPath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

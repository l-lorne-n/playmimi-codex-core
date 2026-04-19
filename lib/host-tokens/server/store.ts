export type PendingOAuthState = {
  userId: string;
  authRequestId: string;
  state: string;
  verifier: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
};

export type BrowserAuthAttempt = {
  userId: string;
  authRequestId: string;
  state: string;
  authorizeUrl: string;
  redirectUri: string;
  status: 'pending' | 'completed' | 'failed' | 'expired';
  authSessionId?: string;
  accountId?: string;
  planType?: string | null;
  error?: string;
  errorDescription?: string;
  createdAt: number;
  expiresAt: number;
  updatedAt: number;
};

export type HostAuthSession = {
  userId: string;
  authSessionId: string;
  accessToken: string;
  refreshToken: string;
  idToken?: string;
  bindToken?: string;
  bindTokenExpiresAt?: number;
  expiresAt: number;
  accountId?: string;
  planType?: string | null;
  connectionSource?: string;
  createdAt: number;
  updatedAt: number;
  revokedAt?: number;
};

export type AiSessionBinding = {
  aiSessionId: string;
  userId: string;
  authSessionId: string;
  createdAt: number;
  updatedAt: number;
  revokedAt?: number;
};

export interface HostTokenStore {
  init(): Promise<void>;
  savePendingState(state: PendingOAuthState): Promise<void>;
  consumePendingState(state: string): Promise<PendingOAuthState | undefined>;
  saveBrowserAuthAttempt(attempt: BrowserAuthAttempt): Promise<void>;
  getBrowserAuthAttempt(authRequestId: string): Promise<BrowserAuthAttempt | undefined>;
  getBrowserAuthAttemptByState(state: string): Promise<BrowserAuthAttempt | undefined>;
  saveAuthSession(session: HostAuthSession): Promise<void>;
  getAuthSession(authSessionId: string): Promise<HostAuthSession | undefined>;
  getLatestActiveAuthSession(userId: string): Promise<HostAuthSession | undefined>;
  revokeAllUserAuthSessions(userId: string, revokedAt: number): Promise<void>;
  saveBinding(binding: AiSessionBinding): Promise<void>;
  getBinding(aiSessionId: string): Promise<AiSessionBinding | undefined>;
  revokeBindingsForAuthSession(authSessionId: string, revokedAt: number): Promise<void>;
}

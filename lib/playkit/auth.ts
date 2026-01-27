const PLAYKIT_API = 'https://lab-staging.playkit.ai';

export interface BalanceInfo {
  gifted: number;
  monthly: number;
  purchased: number;
  total: number;
}

interface PlayerTokenResponse {
  success: boolean;
  globalToken: string;
  balance?: BalanceInfo;
}

/**
 * 使用 Clerk token 获取 PlayKit player token
 */
export async function fetchPlayerToken(clerkToken: string): Promise<PlayerTokenResponse> {
  const response = await fetch(`${PLAYKIT_API}/api/auth/get-player-global-token`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${clerkToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Failed to get player token: ${response.status}`);
  }

  const data = await response.json();

  if (!data.success || !data.globalToken) {
    throw new Error('Invalid response from PlayKit API');
  }

  return {
    success: data.success,
    globalToken: data.globalToken,
    balance: data.balance,
  };
}

/**
 * 获取并存储 PlayKit player token 和 balance
 */
export async function fetchAndStorePlayerToken(clerkToken: string): Promise<BalanceInfo | undefined> {
  const { globalToken, balance } = await fetchPlayerToken(clerkToken);
  localStorage.setItem('shared_token', globalToken);
  if (balance) {
    localStorage.setItem('playkit_balance', JSON.stringify(balance));
  }
  console.log('[PlayKit] Player token stored');
  return balance;
}

/**
 * 获取已存储的 token
 */
export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('shared_token');
}

/**
 * 获取已存储的 balance
 */
export function getStoredBalance(): BalanceInfo | null {
  if (typeof window === 'undefined') return null;
  const stored = localStorage.getItem('playkit_balance');
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}

/**
 * 更新存储的 balance
 */
export function updateStoredBalance(balance: BalanceInfo): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('playkit_balance', JSON.stringify(balance));
}

/**
 * 清除 token 和 balance
 */
export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('shared_token');
  localStorage.removeItem('playkit_balance');
}

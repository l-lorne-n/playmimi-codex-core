const PLAYKIT_API = 'https://lab-staging.playkit.ai';

/**
 * 使用 Clerk token 获取 PlayKit player token
 */
export async function fetchPlayerToken(clerkToken: string): Promise<{ globalToken: string; balance: number }> {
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
    globalToken: data.globalToken,
    balance: data.balance ?? 0,
  };
}

/**
 * 获取并存储 PlayKit player token 和 balance
 */
export async function fetchAndStorePlayerToken(clerkToken: string): Promise<number> {
  const { globalToken, balance } = await fetchPlayerToken(clerkToken);
  localStorage.setItem('shared_token', globalToken);
  localStorage.setItem('playkit_balance', String(balance));
  console.log('[PlayKit] Player token stored, balance:', balance);
  return balance;
}

/**
 * 获取玩家信息（包括最新余额）
 */
export async function fetchPlayerInfo(): Promise<{ credits: number } | null> {
  const token = getStoredToken();
  if (!token) return null;

  try {
    const response = await fetch(`${PLAYKIT_API}/api/external/player-info`, {
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    });

    if (!response.ok) return null;

    const data = await response.json();
    return { credits: data.credits ?? 0 };
  } catch {
    return null;
  }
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
export function getStoredBalance(): number | null {
  if (typeof window === 'undefined') return null;
  const stored = localStorage.getItem('playkit_balance');
  if (!stored) return null;
  const num = parseFloat(stored);
  return isNaN(num) ? null : num;
}

/**
 * 更新存储的 balance
 */
export function updateStoredBalance(balance: number): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('playkit_balance', String(balance));
}

/**
 * 清除 token 和 balance
 */
export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('shared_token');
  localStorage.removeItem('playkit_balance');
}

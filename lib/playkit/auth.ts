const PLAYKIT_API = 'https://lab-staging.playkit.ai/';

/**
 * 使用 Clerk token 获取 PlayKit player token
 */
export async function fetchPlayerToken(clerkToken: string): Promise<string> {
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

  return data.globalToken;
}

/**
 * 获取并存储 PlayKit player token
 */
export async function fetchAndStorePlayerToken(clerkToken: string): Promise<void> {
  const playerToken = await fetchPlayerToken(clerkToken);
  localStorage.setItem('shared_token', playerToken);
  console.log('[PlayKit] Player token stored');
}

/**
 * 获取已存储的 token
 */
export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('shared_token');
}

/**
 * 清除 token
 */
export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('shared_token');
}

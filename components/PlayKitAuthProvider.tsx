'use client';

import { useEffect, useCallback } from 'react';
import { useAuth } from '@clerk/nextjs';
import { fetchAndStorePlayerToken, getStoredToken, clearStoredToken } from '@/lib/playkit/auth';

interface PlayKitAuthProviderProps {
  children: React.ReactNode;
}

export function PlayKitAuthProvider({ children }: PlayKitAuthProviderProps) {
  const { isSignedIn, getToken } = useAuth();

  const initToken = useCallback(async () => {
    if (!isSignedIn) {
      clearStoredToken();
      return;
    }

    // 检查是否已有 token
    if (getStoredToken()) {
      return;
    }

    // 获取 Clerk token 并换取 player token
    try {
      const clerkToken = await getToken();
      if (clerkToken) {
        await fetchAndStorePlayerToken(clerkToken);
      }
    } catch (error) {
      console.error('[PlayKit] Failed to get player token:', error);
    }
  }, [isSignedIn, getToken]);

  useEffect(() => {
    initToken();
  }, [initToken]);

  return <>{children}</>;
}

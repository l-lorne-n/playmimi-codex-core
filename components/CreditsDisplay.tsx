'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Gift, Coins } from 'lucide-react';
import { getStoredBalance, fetchPlayerInfo, updateStoredBalance } from '@/lib/playkit/auth';
import { RechargeModal } from './RechargeModal';

const RECHARGE_URL = 'https://api.playkit.ai/recharge';
const POLL_INTERVAL = 60 * 1000; // 1 minute

interface CreditsDisplayProps {
  balance?: number | null;
  onBalanceUpdate?: (balance: number) => void;
  isSignedIn?: boolean;
}

export function CreditsDisplay({ balance: propBalance, onBalanceUpdate, isSignedIn = true }: CreditsDisplayProps) {
  const t = useTranslations();
  const [balance, setBalance] = useState<number | null>(propBalance ?? null);
  const [open, setOpen] = useState(false);
  const [rechargeOpen, setRechargeOpen] = useState(false);

  // Sync with prop
  useEffect(() => {
    if (propBalance !== undefined && propBalance !== null) {
      setBalance(propBalance);
    }
  }, [propBalance]);

  // Initialize from storage
  useEffect(() => {
    if (balance === null) {
      const stored = getStoredBalance();
      if (stored !== null) setBalance(stored);
    }
  }, [balance]);

  // Fetch latest balance
  const refreshBalance = useCallback(async () => {
    const info = await fetchPlayerInfo();
    if (info) {
      setBalance(info.credits);
      updateStoredBalance(info.credits);
      onBalanceUpdate?.(info.credits);
    }
  }, [onBalanceUpdate]);

  // Poll balance every minute when page is visible
  useEffect(() => {
    let intervalId: NodeJS.Timeout | null = null;

    const startPolling = () => {
      // Initial fetch
      refreshBalance();
      // Set up interval
      intervalId = setInterval(refreshBalance, POLL_INTERVAL);
    };

    const stopPolling = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        startPolling();
      } else {
        stopPolling();
      }
    };

    // Start if visible
    if (document.visibilityState === 'visible') {
      startPolling();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshBalance]);

  const displayBalance = balance ?? 0;

  return (
    <div className="flex items-center gap-2">
      {/* Hidden buttons for future use */}
      <Button variant="outline" size="sm" className="hidden">
        Upgrade
      </Button>
      <Button variant="outline" size="sm" className="hidden">
        Feedback
      </Button>
      <Button variant="outline" size="sm" className="hidden">
        <Gift className="h-4 w-4 mr-1" />
        Refer
      </Button>

      {/* Credits Display with Popover */}
      <Popover open={open} onOpenChange={isSignedIn ? setOpen : undefined}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1.5">
            <Coins className="h-4 w-4" />
            <span className="hidden sm:inline">{isSignedIn ? displayBalance.toFixed(2) : '--'}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 p-0">
          <div className="p-4 space-y-2">
            <h3 className="font-medium text-sm text-muted-foreground">{t('credits.creditBalance')}</h3>
            <p className="text-2xl font-semibold">{displayBalance.toFixed(2)}</p>
          </div>

          <div className="border-t border-border p-2 space-y-2">
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => window.open(RECHARGE_URL, '_blank')}
            >
              {t('credits.redeemCode')}
            </Button>
            <Button
              size="sm"
              className="w-full bg-primary hover:bg-primary/90"
              onClick={() => {
                setOpen(false);
                setRechargeOpen(true);
              }}
            >
              {t('credits.buyCredits')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Recharge Modal */}
      <RechargeModal
        open={rechargeOpen}
        onOpenChange={setRechargeOpen}
        onSuccess={refreshBalance}
      />
    </div>
  );
}

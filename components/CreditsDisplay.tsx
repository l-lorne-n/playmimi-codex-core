'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Gift, Coins } from 'lucide-react';
import { getStoredBalance, type BalanceInfo } from '@/lib/playkit/auth';

const RECHARGE_URL = 'https://api.playkit.ai/recharge';

interface CreditsDisplayProps {
  balance?: BalanceInfo | null;
}

export function CreditsDisplay({ balance: propBalance }: CreditsDisplayProps) {
  const [balance, setBalance] = useState<BalanceInfo | null>(propBalance ?? null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (propBalance) {
      setBalance(propBalance);
    } else {
      const stored = getStoredBalance();
      if (stored) setBalance(stored);
    }
  }, [propBalance]);

  const total = balance?.total ?? 0;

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
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1.5">
            <Coins className="h-4 w-4" />
            <span>{total.toFixed(2)}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-0">
          <div className="p-4 space-y-3">
            <h3 className="font-medium text-sm">Credit Balance</h3>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-600">Gifted credits</span>
                <span>{(balance?.gifted ?? 0).toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Monthly credits</span>
                <span>{(balance?.monthly ?? 0).toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Purchased credits</span>
                <span>{(balance?.purchased ?? 0).toFixed(2)}</span>
              </div>
            </div>
          </div>

          <div className="border-t border-zinc-200 p-2 space-y-2">
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => window.open(RECHARGE_URL, '_blank')}
            >
              Redeem Code
            </Button>
            <Button
              size="sm"
              className="w-full bg-zinc-900 hover:bg-zinc-800"
              onClick={() => window.open(RECHARGE_URL, '_blank')}
            >
              Buy Credits
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

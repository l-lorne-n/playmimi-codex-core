"use client"

/**
 * Stripe Elements 支付组件（简化版）
 */

import { useState, useEffect, useRef, useMemo } from "react"
import { useTranslations } from "next-intl"
import { useTheme } from "next-themes"
import {
  PaymentElement,
  useStripe,
  useElements,
  Elements,
} from "@stripe/react-stripe-js"
import { loadStripe, type Stripe, type StripeElementsOptions } from "@stripe/stripe-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Loader2, CheckCircle, AlertCircle, DollarSign } from "lucide-react"
import { useRegion } from "@/hooks/use-region"

// 延迟初始化 Stripe
let stripePromise: Promise<Stripe | null> | null = null
const getStripe = () => {
  if (!stripePromise && typeof window !== 'undefined') {
    stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!)
  }
  return stripePromise
}

// 充值套餐
const RECHARGE_PACKAGES = [
  { id: 'usd_5', amountUsd: 5, displayName: '$5' },
  { id: 'usd_10', amountUsd: 10, displayName: '$10', popular: true },
  { id: 'usd_25', amountUsd: 25, displayName: '$25' },
  { id: 'usd_50', amountUsd: 50, displayName: '$50' },
  { id: 'usd_100', amountUsd: 100, displayName: '$100' },
]

interface PaymentFormContentProps {
  amountUsd: number
  isChinaUser: boolean
  onSuccess: () => void
  onCancel: () => void
}

function PaymentFormContent({ amountUsd, isChinaUser, onSuccess, onCancel }: PaymentFormContentProps) {
  const t = useTranslations()
  const stripe = useStripe()
  const elements = useElements()
  const [isProcessing, setIsProcessing] = useState(false)
  const [paymentStatus, setPaymentStatus] = useState<'idle' | 'processing' | 'success' | 'error'>('idle')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [elementReady, setElementReady] = useState(false)

  const isMountedRef = useRef(true)
  useEffect(() => {
    isMountedRef.current = true
    return () => { isMountedRef.current = false }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!stripe || !elements) return

    setIsProcessing(true)
    setPaymentStatus('processing')
    setErrorMessage(null)

    try {
      const { error: submitError } = await elements.submit()
      if (!isMountedRef.current) return
      if (submitError) {
        setErrorMessage(submitError.message || "Form validation failed")
        setPaymentStatus('error')
        setIsProcessing(false)
        return
      }

      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/payment/success`,
        },
        redirect: "if_required",
      })

      if (!isMountedRef.current) return

      if (error) {
        setErrorMessage(error.message || "Payment failed")
        setPaymentStatus('error')
        setIsProcessing(false)
      } else if (paymentIntent) {
        if (paymentIntent.status === "succeeded" || paymentIntent.status === "processing") {
          setPaymentStatus('success')
          setTimeout(() => {
            if (isMountedRef.current) onSuccess()
          }, 1500)
        } else {
          setIsProcessing(false)
        }
      }
    } catch {
      if (!isMountedRef.current) return
      setErrorMessage("Payment failed")
      setPaymentStatus('error')
      setIsProcessing(false)
    }
  }

  if (paymentStatus === 'success') {
    return (
      <div className="text-center py-8 space-y-4">
        <CheckCircle className="w-16 h-16 text-green-500 mx-auto" />
        <h3 className="text-xl font-semibold text-green-600">{t('credits.paymentSuccessful')}</h3>
        <p className="text-muted-foreground">
          {t('credits.amountAdded', { amount: `$${amountUsd.toFixed(2)}` })}
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-muted rounded-lg p-4">
        <div className="flex justify-between items-center">
          <span className="text-muted-foreground">{t('credits.amount')}</span>
          <span className="text-2xl font-bold">${amountUsd.toFixed(2)}</span>
        </div>
      </div>

      <PaymentElement
        options={{
          layout: "tabs",
          ...(isChinaUser && {
            paymentMethodOrder: ["alipay", "wechat_pay", "card"],
          }),
        }}
        onReady={() => setElementReady(true)}
      />

      {errorMessage && (
        <div className="flex items-center gap-2 p-3 bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400 rounded-lg">
          <AlertCircle className="h-4 w-4" />
          <span className="text-sm">{errorMessage}</span>
        </div>
      )}

      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={isProcessing}
          className="flex-1"
        >
          {t('common.back')}
        </Button>
        <Button
          type="submit"
          disabled={!stripe || !elements || isProcessing || !elementReady}
          className="flex-1"
        >
          {isProcessing ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t('credits.processing')}
            </>
          ) : (
            t('credits.pay', { amount: `$${amountUsd.toFixed(2)}` })
          )}
        </Button>
      </div>
    </form>
  )
}

interface StripePaymentProps {
  clientSecret: string
  amountUsd: number
  isChinaUser: boolean
  onSuccess: () => void
  onCancel: () => void
}

function StripePaymentWrapper({ clientSecret, amountUsd, isChinaUser, onSuccess, onCancel }: StripePaymentProps) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  const options: StripeElementsOptions = useMemo(() => ({
    clientSecret,
    appearance: {
      theme: isDark ? "night" : "stripe",
      variables: {
        colorPrimary: isDark ? "#e4e4e7" : "#18181b",
        colorBackground: isDark ? "#27272a" : "#ffffff",
        colorText: isDark ? "#e4e4e7" : "#18181b",
        colorDanger: "#dc2626",
        fontFamily: "system-ui, sans-serif",
        borderRadius: "8px",
      },
    },
  }), [clientSecret, isDark])

  return (
    <Elements stripe={getStripe()} options={options}>
      <PaymentFormContent
        amountUsd={amountUsd}
        isChinaUser={isChinaUser}
        onSuccess={onSuccess}
        onCancel={onCancel}
      />
    </Elements>
  )
}

interface RechargeModalProps {
  onSuccess: () => void
  onCancel: () => void
}

// 充值金额限制
const RECHARGE_LIMITS = { minUsd: 1, maxUsd: 1000 }

export function RechargeModal({ onSuccess, onCancel }: RechargeModalProps) {
  const t = useTranslations()
  const { isChina } = useRegion()
  const [selectedPackage, setSelectedPackage] = useState<string>("usd_10")
  const [customAmount, setCustomAmount] = useState<string>("")
  const [viewState, setViewState] = useState<'select' | 'payment'>('select')
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [paymentInfo, setPaymentInfo] = useState<{ amountUsd: number } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedPkg = RECHARGE_PACKAGES.find(p => p.id === selectedPackage)
  const currentAmount = selectedPackage === 'custom'
    ? (parseFloat(customAmount) || 0)
    : (selectedPkg?.amountUsd || 0)

  // 验证自定义金额
  const isValidCustomAmount = selectedPackage === 'custom'
    ? currentAmount >= RECHARGE_LIMITS.minUsd && currentAmount <= RECHARGE_LIMITS.maxUsd
    : true

  const handleProceedToPayment = async () => {
    if (selectedPackage === 'custom' && !isValidCustomAmount) {
      setError(t('credits.invalidAmount', { min: RECHARGE_LIMITS.minUsd, max: RECHARGE_LIMITS.maxUsd }))
      return
    }

    setLoading(true)
    setError(null)

    try {
      const body = selectedPackage === 'custom'
        ? { packageId: 'custom', customAmount: parseFloat(customAmount), isChinaUser: isChina }
        : { packageId: selectedPackage, isChinaUser: isChina }

      const response = await fetch("/api/wallet/create-payment-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Failed to create payment")
      }

      setClientSecret(data.clientSecret)
      setPaymentInfo({ amountUsd: data.amountUsd })
      setViewState('payment')
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create payment")
    } finally {
      setLoading(false)
    }
  }

  // 选择金额视图
  if (viewState === 'select') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-3 gap-3">
          {RECHARGE_PACKAGES.map((pkg) => (
            <Button
              key={pkg.id}
              variant={selectedPackage === pkg.id ? "default" : "outline"}
              className={`h-16 flex-col gap-1 relative ${pkg.popular ? 'ring-2 ring-primary' : ''}`}
              onClick={() => {
                setSelectedPackage(pkg.id)
                setCustomAmount("")
              }}
            >
              {pkg.popular && (
                <span className="absolute -top-2 -right-2 bg-primary text-primary-foreground text-xs px-2 py-0.5 rounded-full">
                  {t('credits.popular')}
                </span>
              )}
              <span className="font-semibold text-lg">{pkg.displayName}</span>
            </Button>
          ))}
        </div>

        {/* 自定义金额 */}
        <div className="space-y-2">
          <Button
            variant={selectedPackage === 'custom' ? "default" : "outline"}
            className="w-full"
            onClick={() => setSelectedPackage('custom')}
          >
            {t('credits.customAmount')}
          </Button>

          {selectedPackage === 'custom' && (
            <div className="relative">
              <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                type="number"
                min={RECHARGE_LIMITS.minUsd}
                max={RECHARGE_LIMITS.maxUsd}
                step="0.01"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder={`${RECHARGE_LIMITS.minUsd} - ${RECHARGE_LIMITS.maxUsd}`}
                className="pl-8"
              />
            </div>
          )}
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400 rounded-lg">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm">{error}</span>
          </div>
        )}

        <div className="flex gap-3">
          <Button variant="outline" onClick={onCancel} className="flex-1">
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleProceedToPayment}
            disabled={loading || !selectedPackage || (selectedPackage === 'custom' && !isValidCustomAmount)}
            className="flex-1"
          >
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t('credits.loading')}
              </>
            ) : (
              t('credits.continueWith', { amount: `$${currentAmount.toFixed(2)}` })
            )}
          </Button>
        </div>

        <p className="text-xs text-center text-muted-foreground">
          {t('credits.securePayment')}
        </p>
      </div>
    )
  }

  // 支付视图
  if (clientSecret && paymentInfo) {
    return (
      <StripePaymentWrapper
        clientSecret={clientSecret}
        amountUsd={paymentInfo.amountUsd}
        isChinaUser={isChina}
        onSuccess={onSuccess}
        onCancel={() => setViewState('select')}
      />
    )
  }

  // Loading
  return (
    <div className="flex flex-col items-center justify-center py-12 space-y-4">
      <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      <p className="text-muted-foreground">{t('credits.preparingPayment')}</p>
    </div>
  )
}

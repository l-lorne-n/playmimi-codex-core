/**
 * 代理主站的 create-payment-intent API
 * POST /api/wallet/create-payment-intent
 */

import { auth } from "@clerk/nextjs/server"

const PLAYKIT_PRODUCTION = 'https://api.playkit.ai'
const PLAYKIT_STAGING = 'https://lab-staging.playkit.ai'
const isProduction = process.env.NEXT_PUBLIC_ENVIRONMENT !== 'STAGING'
const PLAYKIT_API = isProduction ? PLAYKIT_PRODUCTION : PLAYKIT_STAGING

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth()
  if (!userId) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  }

  // 获取 machine token
  const machineToken = process.env.MACHINE_VERIFICATION_TOKEN
  if (!machineToken) {
    console.error("[create-payment-intent] MACHINE_VERIFICATION_TOKEN not configured")
    return new Response(JSON.stringify({ error: "Server configuration error" }), { status: 500 })
  }

  try {
    const body = await request.json()
    const { packageId, customAmount } = body

    // 调用主站 API
    const response = await fetch(`${PLAYKIT_API}/api/service/create-payment-intent`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${machineToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId,
        packageId,
        customAmount,
        isChinaUser: false, // playmimi 暂不支持中国支付方式
        returnUrl: `${process.env.NEXT_PUBLIC_APP_URL || 'https://playmimi.com'}/payment/success`,
      }),
    })

    const data = await response.json()

    if (!response.ok) {
      console.error("[create-payment-intent] Error from main site:", data)
      return new Response(JSON.stringify({ error: data.error || "Failed to create payment" }), {
        status: response.status,
      })
    }

    return new Response(JSON.stringify(data), { status: 200 })
  } catch (error) {
    console.error("[create-payment-intent] Error:", error)
    return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 })
  }
}

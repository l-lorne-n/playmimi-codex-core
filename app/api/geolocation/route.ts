import { NextRequest, NextResponse } from 'next/server'
import { geolocation } from '@vercel/functions'

/**
 * Geolocation detection API
 * GET /api/geolocation
 *
 * Returns whether the user is in China so the payment flow
 * can enable Chinese payment methods (Alipay, WeChat Pay).
 */
export async function GET(request: NextRequest) {
  try {
    const geo = geolocation(request)
    const isChina = geo.country === 'CN'

    return NextResponse.json({
      country: geo.country || null,
      isChina,
    })
  } catch (error) {
    console.error('Geolocation detection failed:', error)
    return NextResponse.json({
      country: null,
      isChina: false,
    })
  }
}

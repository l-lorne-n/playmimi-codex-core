'use client'

import { useState, useEffect } from 'react'

interface RegionInfo {
  country: string | null
  isChina: boolean
  loading: boolean
}

/**
 * Detects user region via /api/geolocation.
 * Used to enable Chinese payment methods (Alipay, WeChat Pay) for users in China.
 */
export function useRegion(): RegionInfo {
  const [region, setRegion] = useState<RegionInfo>({
    country: null,
    isChina: false,
    loading: true,
  })

  useEffect(() => {
    let cancelled = false

    async function detect() {
      try {
        const res = await fetch('/api/geolocation')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()

        if (!cancelled) {
          setRegion({
            country: data.country || null,
            isChina: data.isChina || false,
            loading: false,
          })
        }
      } catch (error) {
        console.error('Failed to detect region:', error)
        if (!cancelled) {
          setRegion({ country: null, isChina: false, loading: false })
        }
      }
    }

    detect()
    return () => { cancelled = true }
  }, [])

  return region
}

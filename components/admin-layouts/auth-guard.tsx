"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { getToken } from "@/lib/monitoring-api"

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  // Three states: null = belum dicek (SSR/hydration), true = ada token, false = tidak ada
  const [hasToken, setHasToken] = useState<boolean | null>(null)

  useEffect(() => {
    const token = getToken()
    if (!token) {
      router.replace("/auth/login")
      setHasToken(false)
    } else {
      setHasToken(true)
    }
  }, [router])

  // Belum selesai hydration — tampilkan spinner sebentar
  if (hasToken === null) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background text-sm text-muted-foreground">
        Memeriksa sesi...
      </div>
    )
  }

  // Token tidak ada — redirect sudah dipicu, tampilkan blank agar tidak flicker
  if (!hasToken) return null

  return <>{children}</>
}

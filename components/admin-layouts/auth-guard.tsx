"use client"

import { useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { getToken } from "@/lib/monitoring-api"

const emptySubscribe = () => () => {}

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const hasToken = useSyncExternalStore(
    emptySubscribe,
    () => Boolean(getToken()),
    () => false,
  )

  useEffect(() => {
    if (!getToken()) {
      router.replace("/auth/login")
    }
  }, [router])

  if (!hasToken) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background text-sm text-muted-foreground">
        Memeriksa sesi...
      </div>
    )
  }

  return <>{children}</>
}

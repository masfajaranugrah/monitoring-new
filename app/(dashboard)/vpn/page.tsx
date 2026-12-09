import { Suspense } from "react"
import { VpnClient } from "@/components/monitoring/vpn-client"

export default function VpnPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
          Memuat koneksi VPN...
        </div>
      }
    >
      <VpnClient />
    </Suspense>
  )
}

import { Suspense } from "react"
import { CustomersClient } from "@/components/monitoring/customers-client"

export default function CustomersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
          Memuat daftar pelanggan...
        </div>
      }
    >
      <CustomersClient />
    </Suspense>
  )
}

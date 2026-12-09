
import { Skeleton } from "@/components/ui/skeleton"

export default function DashboardLoading() {
  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-32 rounded-xl" />
        ))}
      </div>

      {/* Dashboard cards */}
      <div className="grid grid-cols-12 gap-4">
        <Skeleton className="col-span-12 h-[500px] rounded-xl xl:col-span-6" />
        <Skeleton className="col-span-12 h-[280px] rounded-xl xl:col-span-6" />
        <Skeleton className="col-span-12 h-[280px] rounded-xl xl:col-span-4" />
        <Skeleton className="col-span-12 h-[280px] rounded-xl xl:col-span-4" />
        <Skeleton className="col-span-12 h-[280px] rounded-xl xl:col-span-4" />
      </div>
    </div>
  )
}

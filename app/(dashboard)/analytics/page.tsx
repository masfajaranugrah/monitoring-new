
import dynamic from "next/dynamic"

function AnalyticsCardLoader({
  className = "min-h-[280px]",
}: {
  className?: string
}) {
  return (
    <div
      className={`flex items-center justify-center rounded-xl border bg-muted ${className}`}
    >
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
        Loading...
      </div>
    </div>
  )
}

// -----------------------------------------------------------------------------
// Lazy loaded components
// -----------------------------------------------------------------------------

const AnalyticsHeader = dynamic(
  () =>
    import("@/components/analytics/analytics-header").then(
      (module) => module.AnalyticsHeader
    ),
  {
    loading: () => <AnalyticsCardLoader className="min-h-20" />,
  }
)

const AnalyticsWelcomeBanner = dynamic(
  () =>
    import("@/components/analytics/analytics-welcome-banner").then(
      (module) => module.AnalyticsWelcomeBanner
    ),
  {
    loading: () => <AnalyticsCardLoader className="min-h-32" />,
  }
)

const MetricsGrid = dynamic(
  () =>
    import("@/components/analytics/metrics-grid").then(
      (module) => module.MetricsGrid
    ),
  {
    loading: () => <AnalyticsCardLoader className="min-h-40" />,
  }
)

const KpiCards = dynamic(
  () =>
    import("@/components/analytics/kpi-cards").then(
      (module) => module.KpiCards
    ),
  {
    loading: () => <AnalyticsCardLoader className="min-h-40" />,
  }
)

const TopPerformingDealsTable = dynamic(
  () =>
    import("@/components/analytics/top-performing-reps").then(
      (module) => module.TopPerformingDealsTable
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const PipelineStageChart = dynamic(
  () =>
    import("@/components/analytics/pipeline-stage-chart").then(
      (module) => module.PipelineStageChart
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const LeadSourcesChart = dynamic(
  () =>
    import("@/components/analytics/lead-sources-chart").then(
      (module) => module.LeadSourcesChart
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const TeamLeaderboard = dynamic(
  () =>
    import("@/components/analytics/team-leaderboard").then(
      (module) => module.TeamLeaderboard
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const TopDeals = dynamic(
  () =>
    import("@/components/analytics/top-deals").then(
      (module) => module.TopDeals
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const ChannelPerformance = dynamic(
  () =>
    import("@/components/analytics/channel-performance").then(
      (module) => module.ChannelPerformance
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

const DealsOutcomeChart = dynamic(
  () =>
    import("@/components/analytics/deals-outcome-chart").then(
      (module) => module.DealsOutcomeChart
    ),
  {
    loading: () => (
      <AnalyticsCardLoader className="min-h-[400px] w-full" />
    ),
  }
)

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function AnalyticsPage() {
  return (
    <div className="flex flex-1 flex-col gap-4">
      <AnalyticsHeader />

      <AnalyticsWelcomeBanner />

      <MetricsGrid />

      <KpiCards />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Top Performing Deals Table */}
        <div className="flex xl:col-span-8">
          <TopPerformingDealsTable />
        </div>

        {/* Pipeline Stage Chart */}
        <div className="flex xl:col-span-4">
          <PipelineStageChart />
        </div>

        {/* Lead Sources Chart */}
        <div className="flex xl:col-span-4">
          <LeadSourcesChart />
        </div>

        {/* Team Leaderboard */}
        <div className="flex xl:col-span-4">
          <TeamLeaderboard />
        </div>

        {/* Top Deals */}
        <div className="flex xl:col-span-4">
          <TopDeals />
        </div>

        {/* Channel Performance */}
        <div className="flex xl:col-span-8">
          <ChannelPerformance />
        </div>

        {/* Deals Outcome Chart */}
        <div className="flex xl:col-span-4">
          <DealsOutcomeChart />
        </div>
      </div>
    </div>
  )
}

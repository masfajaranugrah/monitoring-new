import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { AppHeader } from "@/components/admin-layouts/app-header"
import { AppSidebar } from "@/components/admin-layouts/app-sidebar"
import { AuthGuard } from "@/components/admin-layouts/auth-guard"

export default function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <AuthGuard>
      <SidebarProvider className="h-svh overflow-hidden">
        <AppSidebar />

        <SidebarInset className="overflow-hidden">
          <AppHeader />

          <main data-slot="dashboard-main" className="min-h-0 flex-1 overflow-y-auto p-4">
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </AuthGuard>
  )
}

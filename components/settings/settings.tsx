"use client"

import { Suspense, useCallback } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

import { SettingsContent } from "@/components/settings/settings-content"
import { SettingsHeader } from "@/components/settings/settings-header"
import {
  SettingsSidebar,
  type SettingSection,
} from "@/components/settings/settings-sidebar"

const VALID_SECTIONS = new Set<SettingSection>([
  "account",
  "appearance",
  "monitoring",
  "sounds",
  "users",
  "system",
])

function resolveSection(value: string | null): SettingSection {
  if (value && VALID_SECTIONS.has(value as SettingSection)) {
    return value as SettingSection
  }
  return "monitoring"
}

function SettingsInner() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const activeSection = resolveSection(searchParams.get("section"))

  const handleSectionChange = useCallback(
    (section: SettingSection) => {
      const next = new URLSearchParams(searchParams.toString())
      next.set("section", section)
      router.replace(`${pathname}?${next.toString()}`, { scroll: false })
    },
    [pathname, router, searchParams]
  )

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      <SettingsHeader />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <aside className="w-full shrink-0 lg:sticky lg:top-6 lg:w-64">
          <SettingsSidebar
            activeSection={activeSection}
            onSectionChange={handleSectionChange}
          />
        </aside>

        <main className="min-w-0 flex-1">
          <SettingsContent activeSection={activeSection} />
        </main>
      </div>
    </div>
  )
}

export function Settings() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-7xl space-y-6">
          <SettingsHeader />
        </div>
      }
    >
      <SettingsInner />
    </Suspense>
  )
}

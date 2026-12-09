import { AppearanceSettings } from "@/components/settings/appearance-settings"
import {
  AccountSettingsSection,
  MonitoringSettingsSection,
  SoundSettingsSection,
  SystemHealthSettingsSection,
  UsersSettingsSection,
} from "@/components/settings/noc-settings-sections"
import type { SettingSection } from "@/components/settings/settings-sidebar"

interface SettingsContentProps {
  activeSection: SettingSection
}

export function SettingsContent({ activeSection }: SettingsContentProps) {
  switch (activeSection) {
    case "account":
      return <AccountSettingsSection />
    case "appearance":
      return <AppearanceSettings />
    case "monitoring":
      return <MonitoringSettingsSection />
    case "sounds":
      return <SoundSettingsSection />
    case "users":
      return <UsersSettingsSection />
    case "system":
      return <SystemHealthSettingsSection />
    default:
      return null
  }
}

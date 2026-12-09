"use client"

import * as React from "react"

export type Theme = "light" | "dark" | "system"
export type Accent =
  | "default"
  | "blue"
  | "violet"
  | "indigo"
  | "green"
  | "orange"
  | "rose"
  | "teal"
  | "slate"
export type Density = "comfortable" | "compact"
export type SidebarMode = "expanded" | "icon-only"

export interface AppearancePreferences {
  theme: Theme
  accent: Accent
  density: Density
  sidebar: SidebarMode
}

export const APPEARANCE_STORAGE_KEY = "nexora_appearance_settings"
const SIDEBAR_COOKIE_NAME = "sidebar_state"
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7

export const ACCENT_OPTIONS = [
  { id: "default", label: "Default", value: "#171717", darkValue: "#e5e5e5", darkForeground: "#171717" },
  { id: "blue", label: "Blue", value: "#2563eb", darkValue: "#3b82f6", darkForeground: "#ffffff" },
  { id: "violet", label: "Violet", value: "#7c3aed", darkValue: "#8b5cf6", darkForeground: "#ffffff" },
  { id: "indigo", label: "Indigo", value: "#4f46e5", darkValue: "#6366f1", darkForeground: "#ffffff" },
  { id: "green", label: "Green", value: "#16a34a", darkValue: "#22c55e", darkForeground: "#052e16" },
  { id: "orange", label: "Orange", value: "#ea580c", darkValue: "#f97316", darkForeground: "#ffffff" },
  { id: "rose", label: "Rose", value: "#e11d48", darkValue: "#f43f5e", darkForeground: "#ffffff" },
  { id: "teal", label: "Teal", value: "#0d9488", darkValue: "#14b8a6", darkForeground: "#042f2e" },
  { id: "slate", label: "Slate", value: "#475569", darkValue: "#64748b", darkForeground: "#ffffff" },
] as const

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme: "system",
  accent: "default",
  density: "comfortable",
  sidebar: "expanded",
}

const VALID_THEMES = new Set<Theme>(["light", "dark", "system"])
const VALID_ACCENTS = new Set<Accent>(ACCENT_OPTIONS.map((item) => item.id))
const VALID_DENSITIES = new Set<Density>(["comfortable", "compact"])
const VALID_SIDEBARS = new Set<SidebarMode>(["expanded", "icon-only"])

function readStoredAppearance(): AppearancePreferences {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE
  const next: AppearancePreferences = { ...DEFAULT_APPEARANCE }

  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearancePreferences>
      if (parsed.theme && VALID_THEMES.has(parsed.theme)) next.theme = parsed.theme
      if (parsed.accent && VALID_ACCENTS.has(parsed.accent)) next.accent = parsed.accent
      if (parsed.density && VALID_DENSITIES.has(parsed.density)) next.density = parsed.density
      if (parsed.sidebar && VALID_SIDEBARS.has(parsed.sidebar)) next.sidebar = parsed.sidebar
    }
  } catch {
    // Ignore invalid JSON in localStorage
  }

  // Keep compatibility with legacy "theme" key used by ThemeToggle
  try {
    const savedTheme = localStorage.getItem("theme") as Theme | null
    if (savedTheme && VALID_THEMES.has(savedTheme)) {
      next.theme = savedTheme
    }
  } catch {
    // Ignore localStorage read errors
  }

  return next
}

function applyAccentTokens(accent: Accent, isDark: boolean) {
  const root = document.documentElement
  if (accent === "default") {
    root.style.removeProperty("--primary")
    root.style.removeProperty("--primary-foreground")
    root.style.removeProperty("--ring")
    root.style.removeProperty("--sidebar-primary")
    root.style.removeProperty("--sidebar-primary-foreground")
    root.style.removeProperty("--sidebar-ring")
    delete root.dataset.accent
    return
  }

  const found = ACCENT_OPTIONS.find((item) => item.id === accent)
  if (!found) return

  const primary = isDark ? found.darkValue : found.value
  const fg = isDark ? found.darkForeground : "#ffffff"

  root.dataset.accent = accent
  root.style.setProperty("--primary", primary)
  root.style.setProperty("--primary-foreground", fg)
  root.style.setProperty("--ring", primary)
  root.style.setProperty("--sidebar-primary", primary)
  root.style.setProperty("--sidebar-primary-foreground", fg)
  root.style.setProperty("--sidebar-ring", primary)
}

function applyDocumentAppearance(prefs: AppearancePreferences) {
  if (typeof window === "undefined") return
  const root = document.documentElement
  const isDark =
    prefs.theme === "dark" ||
    (prefs.theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)

  root.classList.toggle("dark", isDark)
  root.dataset.density = prefs.density
  applyAccentTokens(prefs.accent, isDark)
}

function notifySidebarMode(sidebar: SidebarMode) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("nexora:sidebar-mode", { detail: { sidebar } }))
}

function persistAppearance(prefs: AppearancePreferences) {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs))
    localStorage.setItem("theme", prefs.theme)
    document.cookie = `${SIDEBAR_COOKIE_NAME}=${prefs.sidebar === "expanded"}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`
  } catch {
    // Ignore storage write errors
  }
}

type AppearanceContextValue = {
  appearance: AppearancePreferences
  savedAppearance: AppearancePreferences
  previewAppearance: (patch: Partial<AppearancePreferences>) => void
  saveAppearance: (next?: AppearancePreferences) => boolean
  resetAppearance: () => void
  revertAppearance: () => void
  setTheme: (theme: Theme) => void
}

const AppearanceContext = React.createContext<AppearanceContextValue | undefined>(undefined)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [appearance, setAppearance] = React.useState<AppearancePreferences>(DEFAULT_APPEARANCE)
  const [savedAppearance, setSavedAppearance] = React.useState<AppearancePreferences>(DEFAULT_APPEARANCE)

  // Hydrate saved preferences on mount
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      const stored = readStoredAppearance()
      setAppearance(stored)
      setSavedAppearance(stored)
      applyDocumentAppearance(stored)
      notifySidebarMode(stored.sidebar)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  // Apply theme, accent, density whenever active appearance changes
  React.useEffect(() => {
    applyDocumentAppearance(appearance)

    if (appearance.theme === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)")
      const listener = () => applyDocumentAppearance(appearance)
      mq.addEventListener("change", listener)
      return () => mq.removeEventListener("change", listener)
    }
  }, [appearance])

  // Sync across tabs
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === APPEARANCE_STORAGE_KEY || e.key === "theme") {
        const stored = readStoredAppearance()
        setAppearance(stored)
        setSavedAppearance(stored)
        applyDocumentAppearance(stored)
        notifySidebarMode(stored.sidebar)
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const previewAppearance = React.useCallback((patch: Partial<AppearancePreferences>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch }
      if (patch.sidebar && patch.sidebar !== prev.sidebar) {
        notifySidebarMode(patch.sidebar)
      }
      return next
    })
  }, [])

  const saveAppearance = React.useCallback(
    (explicitNext?: AppearancePreferences) => {
      const target = explicitNext ?? appearance
      try {
        persistAppearance(target)
        setAppearance(target)
        setSavedAppearance(target)
        applyDocumentAppearance(target)
        notifySidebarMode(target.sidebar)
        return true
      } catch {
        return false
      }
    },
    [appearance]
  )

  const resetAppearance = React.useCallback(() => {
    persistAppearance(DEFAULT_APPEARANCE)
    setAppearance(DEFAULT_APPEARANCE)
    setSavedAppearance(DEFAULT_APPEARANCE)
    applyDocumentAppearance(DEFAULT_APPEARANCE)
    notifySidebarMode(DEFAULT_APPEARANCE.sidebar)
  }, [])

  const revertAppearance = React.useCallback(() => {
    setAppearance(savedAppearance)
    applyDocumentAppearance(savedAppearance)
    notifySidebarMode(savedAppearance.sidebar)
  }, [savedAppearance])

  const setTheme = React.useCallback((newTheme: Theme) => {
    setAppearance((prev) => {
      const next = { ...prev, theme: newTheme }
      persistAppearance(next)
      setSavedAppearance(next)
      return next
    })
  }, [])

  const value = React.useMemo<AppearanceContextValue>(
    () => ({
      appearance,
      savedAppearance,
      previewAppearance,
      saveAppearance,
      resetAppearance,
      revertAppearance,
      setTheme,
    }),
    [appearance, savedAppearance, previewAppearance, saveAppearance, resetAppearance, revertAppearance, setTheme]
  )

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
}

export function useTheme() {
  const context = React.useContext(AppearanceContext)
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider")
  }
  return { theme: context.appearance.theme, setTheme: context.setTheme }
}

export function useAppearance() {
  const context = React.useContext(AppearanceContext)
  if (!context) {
    throw new Error("useAppearance must be used within ThemeProvider")
  }
  return context
}

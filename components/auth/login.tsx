"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import {
  Activity,
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Network,
  RadioTower,
  Router,
  ShieldCheck,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api, setToken } from "@/lib/monitoring-api"

export function Login() {
  const router = useRouter()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError("")
    setLoading(true)

    try {
      const data = await api.post<{ token: string; user: unknown }>("/api/auth/login", {
        username: username.trim(),
        password,
      })
      setToken(data.token)
      localStorage.setItem("user", JSON.stringify(data.user))
      router.push("/dashboard")
      router.refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Login gagal."
      setError(msg || "Username atau password tidak valid.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative flex min-h-svh flex-col overflow-hidden bg-background">
      {/* Dot pattern */}
      <div className="pointer-events-none absolute inset-0 text-neutral-400/70 [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:16px_16px] [mask-image:radial-gradient(700px_circle_at_center,white,transparent)]" />

      {/* Header */}
      <header className="relative z-20 flex h-20 items-center justify-between px-6 lg:px-12">
        <Link href="/" className="hero-in flex items-center gap-2.5 text-sm font-semibold">
          <div className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
            <RadioTower className="size-4" />
          </div>
          Nexora NOC
        </Link>

        <div className="hero-in flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5 text-emerald-500" />
          <span>ISP Control Center</span>
        </div>
      </header>

      {/* Main */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-8">
        <div className="grid w-full max-w-5xl items-center gap-12 lg:grid-cols-[1fr_390px] lg:gap-16">
          {/* Left content */}
          <section className="hidden lg:block">
            <div className="hero-in mb-5 inline-flex items-center gap-2 rounded-full border bg-background/70 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-sm">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              Real-time ICMP &amp; VPN Monitoring
            </div>

            <h1 className="hero-in max-w-xl text-4xl font-semibold tracking-tight xl:text-5xl">
              Monitor your network{" "}
              <span className="text-primary">smarter.</span>
            </h1>

            <p className="hero-in mt-6 max-w-lg text-base leading-7 text-muted-foreground">
              Welcome to Nexora NOC. Monitor customer uptime, track ping latency,
              manage VPN tunnels, inspect optical modem diagnostics, and control
              backups from one unified workspace.
            </p>

            {/* Feature cards */}
            <div className="hero-in mt-12 grid grid-cols-3 gap-3 max-w-lg">
              {[
                { label: "Live Map", value: "GIS & ODP", icon: RadioTower },
                { label: "Ping Engine", value: "Real-time", icon: Activity },
                { label: "VPN & Modem", value: "Integrated", icon: Network },
              ].map((item) => {
                const Icon = item.icon
                return (
                  <div
                    key={item.label}
                    className="rounded-xl border bg-card/80 p-3.5 backdrop-blur-sm"
                  >
                    <Icon className="mb-2 size-4 text-primary" />
                    <p className="text-xs text-muted-foreground">{item.label}</p>
                    <p className="text-sm font-semibold">{item.value}</p>
                  </div>
                )
              })}
            </div>
          </section>

          {/* Login card */}
          <div className="hero-in w-full rounded-2xl border bg-background/90 p-7 shadow-xl backdrop-blur-md sm:p-8">
            <div className="mb-6 flex items-center gap-2.5 lg:hidden">
              <div className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Router className="size-4" />
              </div>
              <span className="text-sm font-semibold">Nexora NOC</span>
            </div>

            <h2 className="text-xl font-semibold tracking-tight">Welcome back</h2>

            <p className="mb-6 mt-1.5 text-sm text-muted-foreground">
              Sign in to access your monitoring dashboard.
            </p>

            <form
              className="grid gap-5"
              onSubmit={handleSubmit}
              onChange={() => error && setError("")}
            >
              <div className="grid gap-2">
                <Label htmlFor="username">Username</Label>
                <Input
                  id="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  autoComplete="username"
                  required
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={showPassword ? "hide" : "show"}
                        initial={{ opacity: 0, scale: 0.8 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.8 }}
                        transition={{ duration: 0.12 }}
                        className="flex"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </motion.span>
                    </AnimatePresence>
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {error ? (
                  <motion.div
                    role="alert"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <motion.div
                whileTap={{ scale: 0.98 }}
                whileHover={{ scale: 1.01 }}
                transition={{ duration: 0.15 }}
              >
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Signing in...
                    </>
                  ) : (
                    "Sign in"
                  )}
                </Button>
              </motion.div>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5" />
              <span>Authenticated via JWT</span>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="hero-in relative z-20 flex flex-col items-center justify-between gap-4 px-6 pb-6 pt-4 text-xs text-muted-foreground sm:flex-row sm:px-10 lg:px-12">
        <p>© {new Date().getFullYear()} Nexora NOC. Network Operations Dashboard.</p>
        <div className="flex items-center gap-4">
          <span>ICMP Monitor</span>
          <span>VPN Manager</span>
          <span>Modem Diagnostics</span>
        </div>
      </footer>
    </div>
  )
}


import Link from "next/link"
import { ArrowLeft } from "lucide-react"

import { Footer } from "./footer"
import { Navbar } from "./navbar"

type LegalPageProps = {
  title: string
  description: string
  sections: { heading: string; body: string }[]
}

export function LegalPage({ title, description, sections }: LegalPageProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <Navbar />

      <main className="mx-auto max-w-3xl px-4 pb-24 pt-32 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to home
        </Link>

        <h1 className="mt-8 text-balance text-4xl font-medium tracking-[-0.04em] sm:text-5xl">
          {title}
        </h1>

        <p className="mt-4 text-base leading-7 text-muted-foreground">
          {description}
        </p>

        <div className="mt-12 space-y-10">
          {sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-xl font-semibold tracking-[-0.02em]">
                {section.heading}
              </h2>
              <p className="mt-3 text-base leading-7 text-muted-foreground">
                {section.body}
              </p>
            </section>
          ))}
        </div>
      </main>

      <Footer />
    </div>
  )
}

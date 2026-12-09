/**
 * Base path for assets/links that can't use Next.js routing helpers.
 *
 * - Dev: "" so the app works at http://localhost:3000 (README default)
 * - Production build/export: "/nexora-nextjs" for subfolder deployment
 *
 * Override with NEXT_PUBLIC_BASE_PATH when needed (e.g. "" or "/nexora-nextjs").
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? ""

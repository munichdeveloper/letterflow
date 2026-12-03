import type { LandingPagePreview } from "@/lib/server/landing-page-preview"

export function LandingPageLink({ preview }: { preview: LandingPagePreview }) {
  return "url" in preview ? (
    <p className="landing-page-link">
      <a href={preview.url} target="_blank" rel="noreferrer">Seite ansehen</a>
      <span className="muted">{preview.displayUrl}</span>
    </p>
  ) : <p className="muted landing-page-link">{preview.message}</p>
}

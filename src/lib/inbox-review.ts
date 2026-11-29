/** Reiter und Tastenkürzel der Prüfansicht im Posteingang (reine Funktionen). */

export type ReviewTab = "brief" | "seite" | "belege" | "verlauf"
export const REVIEW_TABS: ReviewTab[] = ["brief", "seite", "belege", "verlauf"]
export const TAB_LABELS: Record<ReviewTab, string> = { brief: "Brief", seite: "Landingpage", belege: "Belege", verlauf: "Verlauf" }

const DEFAULT_TAB: Record<string, ReviewTab> = { letter_ready: "brief", page_ready: "seite", checked: "belege" }

export function isReviewTab(value: string | null | undefined): value is ReviewTab {
  return REVIEW_TABS.includes(value as ReviewTab)
}

/** Gewählter Reiter: gültiger Query-Parameter, sonst der zum Zustand passende Standard. */
export function reviewTab(state: string, requested?: string | null): ReviewTab {
  return isReviewTab(requested) ? requested : (DEFAULT_TAB[state] ?? "belege")
}

export type ShortcutAction = "approve" | "reject" | "skip"

export type ShortcutEvent = {
  key: string
  repeat?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  /** Tag des fokussierten Elements, falls vorhanden. */
  targetTag?: string | null
  isContentEditable?: boolean
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"])

/** F freigeben, A Ablehnen-Formular öffnen, J nächster Eintrag; nichts, solange ein Eingabefeld den Fokus hat. */
export function shortcutAction(e: ShortcutEvent): ShortcutAction | null {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null
  if (e.isContentEditable || (e.targetTag && EDITABLE_TAGS.has(e.targetTag.toUpperCase()))) return null
  switch (e.key.toLowerCase()) {
    case "f": return "approve"
    case "a": return "reject"
    case "j": return "skip"
    default: return null
  }
}

"use client"

import { useRouter } from "next/navigation"
import { useActionState, useEffect, useRef, useState } from "react"
import { decideLead, type FormState } from "@/app/actions"
import { shortcutAction } from "@/lib/inbox-review"

type Props = {
  campaign: string
  domain: string
  state: string
  approveLabel?: string
  revision?: number
  pdfSha256?: string | null
  canReject: boolean
  canResume: boolean
  resumeLabel?: string
  /** Aktionsleiste im Posteingang: Tastenkürzel F/A/J, nach einer Entscheidung geht es zu nextHref. */
  bar?: { nextHref: string; hint?: string }
}

/** Knöpfe für die Entscheidung eines Menschen. Jede Form schickt mit, was angezeigt wurde. */
export function LeadDecision(props: Props) {
  const [rejecting, setRejecting] = useState(false)
  const router = useRouter()
  const approveForm = useRef<HTMLFormElement>(null)
  const bar = props.bar
  const canApprove = !!props.approveLabel
  const nextHref = bar?.nextHref
  // Nach gespeicherter Entscheidung zum nächsten Eintrag; die Navigation hängt an der Aktion, nicht am (neu gemounteten) Bauteil.
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev, form) => {
    const result = await decideLead(prev, form)
    if (result.ok && nextHref) router.push(nextHref)
    return result
  }, {})

  useEffect(() => {
    if (!bar) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const action = shortcutAction({ key: e.key, repeat: e.repeat, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, targetTag: t?.tagName, isContentEditable: t?.isContentEditable })
      if (!action) return
      if (action === "approve" && canApprove && !pending) { e.preventDefault(); approveForm.current?.requestSubmit() }
      else if (action === "reject" && props.canReject) { e.preventDefault(); setRejecting(true) }
      else if (action === "skip" && nextHref) { e.preventDefault(); router.push(nextHref) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [bar, canApprove, pending, props.canReject, nextHref, router])
  const hidden = (
    <>
      <input type="hidden" name="campaign" value={props.campaign} />
      <input type="hidden" name="domain" value={props.domain} />
      <input type="hidden" name="expectedState" value={props.state} />
      {props.revision !== undefined && <input type="hidden" name="revision" value={props.revision} />}
      {props.pdfSha256 && <input type="hidden" name="pdfSha256" value={props.pdfSha256} />}
    </>
  )
  if (!props.approveLabel && !props.canReject && !props.canResume) return null
  return (
    <div className={bar ? "actionbar" : "card"}>
      {bar && rejecting && props.canReject && (
        <form action={action} className="row reject">
          {hidden}
          <input type="hidden" name="decision" value="reject" />
          <input name="reason" placeholder="Grund der Ablehnung" required minLength={3} maxLength={500} autoFocus />
          <button className="danger" disabled={pending}>Endgültig ablehnen</button>
          <button className="secondary" type="button" onClick={() => setRejecting(false)}>Abbrechen</button>
        </form>
      )}
      <div className="row">
        {props.approveLabel && (
          <form action={action} ref={approveForm}>
            {hidden}
            <input type="hidden" name="decision" value="approve" />
            <button disabled={pending}>{props.approveLabel}{bar && <> [F]</>}</button>
          </form>
        )}
        {props.canResume && (
          <form action={action}>
            {hidden}
            <input type="hidden" name="decision" value="resume" />
            <button className="secondary" disabled={pending}>{props.resumeLabel ?? "Weitermachen"}</button>
          </form>
        )}
        {props.canReject && !rejecting && (
          <button className={bar ? "danger" : "secondary"} type="button" onClick={() => setRejecting(true)}>Ablehnen …{bar && <> [A]</>}</button>
        )}
        {bar && nextHref && <button className="secondary" type="button" onClick={() => router.push(nextHref)}>Überspringen [J]</button>}
        {bar?.hint && <span className="muted hint">{bar.hint}</span>}
      </div>
      {props.canReject && rejecting && !bar && (
        <form action={action} className="stack" style={{ marginTop: 12 }}>
          {hidden}
          <input type="hidden" name="decision" value="reject" />
          <label>Grund der Ablehnung<input name="reason" required minLength={3} maxLength={500} autoFocus /></label>
          <div className="row">
            <button disabled={pending}>Endgültig ablehnen</button>
            <button className="secondary" type="button" onClick={() => setRejecting(false)}>Abbrechen</button>
          </div>
        </form>
      )}
      {state.error && <p className="bad" role="alert">{state.error}</p>}
      {state.ok && <p className="ok">{state.ok}</p>}
    </div>
  )
}

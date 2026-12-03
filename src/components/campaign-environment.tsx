import { CAMPAIGN_ENVIRONMENT_LABELS, type CampaignEnvironment } from "@/lib/campaigns"

export function CampaignEnvironmentBadge({ environment }: { environment: CampaignEnvironment }) {
  return <span className={`campaign-environment campaign-environment-${environment}`} title="Kampagnenumgebung">{CAMPAIGN_ENVIRONMENT_LABELS[environment]}</span>
}

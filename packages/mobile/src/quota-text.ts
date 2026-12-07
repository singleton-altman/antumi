import { quotaVerdict, tightestWindow, type AgentUsage, type ModelProvider, type ProviderPlanUsage, type QuotaReading, type QuotaVerdict, type ResetCreditOutcome, type UsageWindow } from '@antumi/protocol'
import { clock } from './chat-text'
import { locale, t } from './i18n'

// How the phone words usage limits (desktop usage-format and AgentQuota), in this app's words.

// Built-in coding/token plan presets whose quotas come from core's planUsage rather than New API's
// /api/usage/token endpoint. Even if New API monitoring was toggled on for one, never fall back to
// New API's "Quota query failed" readout.
const PLAN_USAGE_PRESETS: ReadonlySet<ModelProvider['preset']> = new Set([
  'minimax-cn', 'minimax', 'zhipu-glm-coding', 'zai-glm-coding'
])

// A reset card this close to expiring gets highlighted, matching desktop UsageBar.
const EXPIRING_SOON_MS = 24 * 60 * 60_000

export function windowName(window: UsageWindow): string {
  const period = t(window.kind === 'session' ? 'quotaSession' : window.kind === 'daily' ? 'quotaDaily' : window.kind === 'monthly' ? 'quotaMonthly' : 'quotaWeekly')
  return window.model ? `${window.model} ${period}` : period
}

// Within a day as how long is left, further off as when; `compact` keeps to how long, in days.
export function resetText(window: UsageWindow, now = Date.now(), compact = false): string {
  if (window.resetsAt === null) return ''
  const minutes = Math.ceil((window.resetsAt - now) / 60_000)
  if (minutes <= 0) return t('quotaResetting')
  if (minutes < 60) return t('quotaResetsIn', { when: t('durationMinutes', { minutes }) })
  if (minutes < 24 * 60) return t('quotaResetsIn', { when: t('durationHours', { hours: Math.floor(minutes / 60) }) })
  if (compact) return t('quotaResetsIn', { when: t('durationDays', { days: Math.floor(minutes / (24 * 60)) }) })
  return t('quotaResetsAt', { time: clock(window.resetsAt, now) })
}

export function usedText(window: UsageWindow): string {
  return window.usedPercent >= 100 ? t('quotaSpent') : t('quotaUsed', { percent: Math.round(window.usedPercent) })
}

export function hasVisibleResetCredits(usage: Pick<AgentUsage, 'resetCredits'>): boolean {
  return Boolean(usage.resetCredits && (usage.resetCredits.available > 0 || usage.resetCredits.blockedBy))
}

export function hasAgentQuotaCard(usage: AgentUsage): boolean {
  return usage.status !== 'signed-out' && (usage.windows.length > 0 || hasVisibleResetCredits(usage))
}

export function resetCreditExpiresSoon(expiresAt: number | null, now = Date.now()): boolean {
  return expiresAt !== null && expiresAt - now < EXPIRING_SOON_MS
}

export function resetCreditDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return t('durationLessThanMinute')
  if (minutes < 60) return t('durationMinutes', { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return minutes % 60 ? t('durationHoursMinutes', { hours, minutes: minutes % 60 }) : t('durationHours', { hours })
  }
  const days = Math.floor(hours / 24)
  return hours % 24 ? t('durationDaysHours', { days, hours: hours % 24 }) : t('durationDays', { days })
}

export function resetCreditExpiryText(expiresAt: number | null, now = Date.now()): string {
  if (expiresAt === null) return t('resetCardNoExpiry')
  if (expiresAt <= now) return t('resetCardExpired')
  const date = new Date(expiresAt)
  const time = date.toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
  return t('resetCardExpiresLeft', { month: date.getMonth() + 1, day: date.getDate(), time, left: resetCreditDuration(expiresAt - now) })
}

export function resetCreditClearsText(clears: readonly UsageWindow['kind'][]): string {
  const session = clears.includes('session')
  const weekly = clears.includes('weekly')
  if (session && weekly) return t('resetCardClearsBoth')
  return session ? t('resetCardClearsSession') : weekly ? t('resetCardClearsWeekly') : ''
}

// Said before a reset card is spent: it cannot be undone, and windows with room left waste it.
export function resetCreditSpendNote(usage: AgentUsage, clearing: readonly UsageWindow['kind'][]): string {
  const clears = resetCreditClearsText(clearing)
  const tightest = tightestWindow(usage.windows)
  const room = tightest && tightest.usedPercent < 100 ? t('resetCardRoomHint', { percent: 100 - Math.round(tightest.usedPercent) }) : ''
  return t('resetCardSpendNote', { action: clears || t('resetCardRestoreQuota'), room })
}

export function resetCreditOutcomeText(outcome: ResetCreditOutcome): string {
  switch (outcome) {
    case 'reset': return t('resetCardOutcomeReset')
    case 'nothing-to-reset': return t('resetCardOutcomeNothing')
    case 'no-credit': return t('resetCardOutcomeNoCredit')
    case 'already-used': return t('resetCardOutcomeAlreadyUsed')
  }
}

// The agents worth a word, each with the window that binds it first; one signed out or not read
// yet says nothing rather than guessing.
export function shownQuotas(usage: readonly AgentUsage[] | null, now = Date.now()): { usage: AgentUsage; verdict: QuotaVerdict & { window: UsageWindow } }[] {
  return (usage ?? []).flatMap((each) => {
    const verdict = quotaVerdict(each, now)
    return verdict.window ? [{ usage: each, verdict: { ...verdict, window: verdict.window } }] : []
  })
}

export function hasPlanUsage(provider: ModelProvider): provider is ModelProvider & { planUsage: ProviderPlanUsage } {
  const plan = provider.planUsage
  return plan !== undefined && plan.status !== 'signed-out' && (plan.windows.length > 0 || plan.status === 'error')
}

export function hasNewApiQuota(provider: ModelProvider): boolean {
  return provider.newApiThreshold != null && provider.planUsage === undefined && !PLAN_USAGE_PRESETS.has(provider.preset)
}

export function quotaProviders(providers: readonly ModelProvider[]): ModelProvider[] {
  return providers.filter((provider) => hasPlanUsage(provider) || hasNewApiQuota(provider))
}

export type ShownProviderPlan = { provider: ModelProvider; planUsage: ProviderPlanUsage; window: UsageWindow | null }

export function shownProviderPlans(providers: readonly ModelProvider[], now = Date.now()): ShownProviderPlan[] {
  return providers.flatMap((provider): ShownProviderPlan[] => {
    if (!hasPlanUsage(provider)) return []
    const verdict = quotaVerdict(provider.planUsage, now)
    if (verdict.window || provider.planUsage.status === 'error') {
      return [{ provider, planUsage: provider.planUsage, window: verdict.window }]
    }
    return []
  })
}

export function planErrorText(planUsage: ProviderPlanUsage): string | null {
  if (planUsage.status !== 'error') return null
  return planUsage.error === 'auth-expired' ? t('quotaKeyRejected') : t('quotaRefreshFailed')
}

// For the agent or provider about to be started: said only once a cap is reached.
export function exhaustedText(usage: QuotaReading | undefined, model: string | null, now = Date.now()): string | null {
  const verdict = quotaVerdict(usage, now, model)
  if (verdict.state !== 'exhausted' || !verdict.window) return null
  const window = windowName(verdict.window)
  return verdict.window.resetsAt === null ? t('quotaExhausted', { window }) : t('quotaExhaustedResets', { window, time: clock(verdict.window.resetsAt, now) })
}

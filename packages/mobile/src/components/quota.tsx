import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  QUOTA_STALE_MS,
  agentDescriptor,
  newApiQuotaText,
  usageAccount,
  usageLevel,
  type AgentUsage,
  type ModelProvider,
  type ProviderPlanUsage,
  type ResetCredit,
  type ResetCreditOutcome,
  type ResetCredits,
  type UsageWindow
} from '@antumi/protocol'
import { ago, locale, t } from '../i18n'
import { agentName } from '../labels'
import {
  hasAgentQuotaCard,
  hasNewApiQuota,
  hasPlanUsage,
  planErrorText,
  quotaProviders,
  resetCreditClearsText,
  resetCreditExpiresSoon,
  resetCreditExpiryText,
  resetCreditOutcomeText,
  resetCreditSpendNote,
  resetText,
  shownProviderPlans,
  shownQuotas,
  usedText,
  windowName
} from '../quota-text'
import { spendResetCredit, useSession } from '../session'
import { radius, space, type, useTheme, type Theme } from '../theme'
import { AgentMark } from './agent-mark'
import { Sheet } from './sheet'
import { pop } from '../navigation'
import { AgentAvatar, Card, Screen, confirmTap, tap } from './ui'

// Each agent's usage limits on the computer: a strip of the tightest ones, and a card per agent.

// Resets count down, so what is shown is redrawn as time passes.
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

// Yellow from 60% used, red from 80%, as on the desktop.
function toneColor(theme: Theme, usedPercent: number, normal: string): string {
  const level = usageLevel(usedPercent)
  return level === 'critical' ? theme.danger : level === 'warning' ? theme.waiting : normal
}

// Spending a reset card, from asking first to what came of it: the credit picked by id, or without
// one whichever the service picks. A failed attempt keeps its requestId so retrying never double-spends.
type Spending =
  | { phase: 'confirm'; creditId?: string }
  | { phase: 'pending'; creditId?: string; requestId: string }
  | { phase: 'failed'; creditId?: string; requestId: string; error: string }
  | { phase: 'done'; outcome: ResetCreditOutcome }

function CompactButton({ label, onPress, primary = false, disabled = false }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        if (primary) confirmTap()
        else tap()
        onPress()
      }}
      style={({ pressed }) => [
        styles.compactButton,
        { backgroundColor: primary ? theme.accent : theme.raised, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }
      ]}
    >
      <Text style={[type.caption, styles.compactButtonText, { color: primary ? theme.accentText : theme.text }]}>{label}</Text>
    </Pressable>
  )
}

function SpendSteps({ usage, credit, spending, onSpend, onChange }: {
  usage: AgentUsage
  credit: ResetCredit | undefined
  spending: Spending
  onSpend: (requestId: string, creditId?: string) => void
  onChange: (spending: Spending | null) => void
}) {
  const theme = useTheme()
  if (spending.phase === 'done') return null
  if (spending.phase === 'pending') {
    return (
      <View style={styles.spendPending} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={theme.accent} />
        <Text style={[type.caption, { color: theme.textMuted }]}>{t('resetCardUsing')}</Text>
      </View>
    )
  }
  const failed = spending.phase === 'failed'
  return (
    <View style={styles.spendSteps}>
      <Text style={[type.caption, { color: failed ? theme.danger : theme.textMuted }]} accessibilityLiveRegion="polite">
        {failed ? spending.error : resetCreditSpendNote(usage, credit?.clears ?? [])}
      </Text>
      <View style={styles.spendActions}>
        <CompactButton
          primary
          label={failed ? t('retry') : t('resetCardConfirm')}
          onPress={() => onSpend(failed ? spending.requestId : randomUUID(), spending.creditId)}
        />
        <CompactButton label={t('cancel')} onPress={() => onChange(null)} />
      </View>
    </View>
  )
}

function ResetCreditSection({ usage, credits, now, separated, spending, onSpend, onChange }: {
  usage: AgentUsage
  credits: ResetCredits
  now: number
  separated: boolean
  spending: Spending | null
  onSpend: (requestId: string, creditId?: string) => void
  onChange: (spending: Spending | null) => void
}) {
  const theme = useTheme()
  const canOperate = useSession((s) => s.welcome?.access === 'operate')
  const canSpend = useSession((s) => s.welcome?.access === 'operate' && s.welcome.features.includes('mobile-reset-credits'))
  const containerStyle = [styles.credits, separated && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingTop: space.md }]
  if (credits.blockedBy === 'cli_version') {
    return (
      <View style={containerStyle}>
        <Text style={[type.caption, { color: theme.textMuted }]}>{t('resetCardUpgradeClaude')}</Text>
      </View>
    )
  }
  const unlisted = credits.available - credits.credits.length
  const busy = spending !== null && spending.phase !== 'done'
  const usableOnPhone = credits.usable === true && canSpend
  // Spent one by one where the service names them; where it does not, the service picks one.
  const byId = usableOnPhone && credits.credits.some((credit) => credit.id)
  const unnamed = usableOnPhone && !byId && credits.available > 0
  const labels = byId ? [] : [...new Set(credits.credits.flatMap((credit) => (credit.label ? [credit.label] : [])))]
  const steps = (credit: ResetCredit | undefined) => spending && (
    <SpendSteps usage={usage} credit={credit} spending={spending} onSpend={onSpend} onChange={onChange} />
  )
  return (
    <View style={containerStyle}>
      <Text style={[type.secondary, styles.creditsTitle, { color: theme.text }]}>{t('resetCardsAvailable', { count: credits.available })}</Text>
      {labels.map((label) => (
        <Text key={label} style={[type.caption, { color: theme.text }]}>{label}</Text>
      ))}
      {credits.credits.map((credit, index) => {
        const clears = resetCreditClearsText(credit.clears)
        const soon = resetCreditExpiresSoon(credit.expiresAt, now)
        const expiry = resetCreditExpiryText(credit.expiresAt, now)
        if (byId && credit.id) {
          const picked = spending !== null && spending.phase !== 'done' && spending.creditId === credit.id
          return (
            <View key={credit.id} style={styles.creditItem}>
              <View style={styles.creditRow}>
                <View style={styles.creditText}>
                  <Text style={[type.secondary, { color: theme.text }]}>{credit.label ?? (clears || t('resetCards'))}</Text>
                  <Text style={[type.caption, { color: soon ? theme.waiting : theme.textMuted }]}>{expiry}</Text>
                </View>
                {!picked ? (
                  <CompactButton label={t('resetCardUse')} disabled={busy} onPress={() => onChange({ phase: 'confirm', creditId: credit.id })} />
                ) : null}
              </View>
              {picked ? steps(credit) : null}
            </View>
          )
        }
        return (
          <Text key={credit.id ?? index} style={[type.caption, { color: soon ? theme.waiting : theme.textMuted }]}>
            {expiry}{clears ? ` · ${clears}` : ''}
          </Text>
        )
      })}
      {unlisted > 0 ? <Text style={[type.caption, { color: theme.textMuted }]}>{t('resetCardMoreWithoutExpiry', { count: unlisted })}</Text> : null}
      {unnamed ? (
        spending === null || spending.phase === 'done' ? (
          <View style={styles.spendActions}>
            <CompactButton label={t('resetCardUseOne')} onPress={() => onChange({ phase: 'confirm' })} />
          </View>
        ) : steps(credits.credits[0])
      ) : null}
      {spending?.phase === 'done' ? (
        <Text
          style={[type.caption, { color: spending.outcome === 'reset' || spending.outcome === 'already-used' ? theme.success : theme.textMuted }]}
          accessibilityLiveRegion="polite"
        >
          {resetCreditOutcomeText(spending.outcome)}
        </Text>
      ) : null}
      {!credits.usable ? (
        <Text style={[type.caption, { color: theme.text3 }]}>{agentDescriptor(usage.agent, locale === 'zh' ? 'zh-CN' : 'en').usageWhere}</Text>
      ) : !canSpend && credits.available > 0 ? (
        <Text style={[type.caption, { color: theme.text3 }]}>{canOperate ? t('resetCardNeedsDesktopUpdate') : t('resetCardNeedsOperate')}</Text>
      ) : null}
    </View>
  )
}

// One chip per agent or provider, its tightest window; tapped, every window of every agent and provider.
export function QuotaStrip() {
  const theme = useTheme()
  const usage = useSession((s) => s.usage)
  const now = useNow()
  const [open, setOpen] = useState(false)
  const providers = quotaProviders(useSession((s) => s.providers))
  const planChips = shownProviderPlans(providers, now)
  const newApiProviders = providers.filter(hasNewApiQuota)
  const shown = shownQuotas(usage, now)
  const shownKeys = new Set(shown.map(({ usage: each }) => `${each.agent}:${each.account ?? ''}`))
  const creditOnlyAgents = (usage ?? []).filter(
    (each) => each.status !== 'signed-out' && each.resetCredits !== null && each.resetCredits.available > 0 && !shownKeys.has(`${each.agent}:${each.account ?? ''}`)
  )
  if (shown.length === 0 && creditOnlyAgents.length === 0 && planChips.length === 0 && newApiProviders.length === 0) return null
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={t('quota')} onPress={() => { tap(); setOpen(true) }} style={styles.strip}>
        {shown.map(({ usage: each, verdict: { window } }) => {
          const reset = resetText(window, now, true)
          const credits = each.resetCredits && each.resetCredits.available > 0 ? each.resetCredits : null
          const creditSoon = credits ? resetCreditExpiresSoon(credits.credits[0]?.expiresAt ?? null, now) : false
          return (
            <View key={`${each.agent}:${each.account ?? ''}`} style={[styles.chip, { backgroundColor: theme.raised }]}>
              <AgentMark agent={each.agent} size={13} color={theme.text} />
              <Text style={[type.caption, styles.percent, { color: toneColor(theme, window.usedPercent, theme.text) }]}>
                {window.usedPercent >= 100 ? t('quotaSpent') : `${Math.round(window.usedPercent)}%`}
              </Text>
              {reset ? <Text style={[type.caption, { color: theme.textMuted }]} numberOfLines={1}>· {reset}</Text> : null}
              {credits ? (
                <Text style={[type.caption, { color: creditSoon ? theme.waiting : theme.textMuted }]} numberOfLines={1}>
                  · {t('resetCardsShort', { count: credits.available })}
                </Text>
              ) : null}
            </View>
          )
        })}
        {creditOnlyAgents.map((each) => {
          const credits = each.resetCredits!
          const creditSoon = resetCreditExpiresSoon(credits.credits[0]?.expiresAt ?? null, now)
          return (
            <View key={`${each.agent}:${each.account ?? ''}`} style={[styles.chip, { backgroundColor: theme.raised }]}>
              <AgentMark agent={each.agent} size={13} color={theme.text} />
              <Text style={[type.caption, { color: creditSoon ? theme.waiting : theme.text }]} numberOfLines={1}>
                {t('resetCardsShort', { count: credits.available })}
              </Text>
            </View>
          )
        })}
        {planChips.map(({ provider, window }) => {
          const reset = window ? resetText(window, now, true) : ''
          return (
            <View key={provider.id} style={[styles.chip, { backgroundColor: theme.raised }]}>
              <Text style={[type.caption, styles.shrink, { color: theme.text }]} numberOfLines={1}>{provider.name}</Text>
              {window ? (
                <>
                  <Text style={[type.caption, styles.percent, { color: toneColor(theme, window.usedPercent, theme.text) }]}>
                    {window.usedPercent >= 100 ? t('quotaSpent') : `${Math.round(window.usedPercent)}%`}
                  </Text>
                  {reset ? <Text style={[type.caption, { color: theme.textMuted }]} numberOfLines={1}>· {reset}</Text> : null}
                </>
              ) : (
                <Text style={[type.caption, styles.percent, { color: theme.danger }]}>!</Text>
              )}
            </View>
          )
        })}
        {newApiProviders.map((provider) => <View key={provider.id} style={[styles.chip, { backgroundColor: theme.raised }]}>
          <Text style={[type.caption, styles.shrink, { color: theme.text }]} numberOfLines={1}>{provider.name}</Text>
        </View>)}
      </Pressable>
      {open ? (
        <Sheet title={t('quota')} onClose={() => setOpen(false)}>
          <QuotaCards usage={usage} now={now} providers={providers} />
        </Sheet>
      ) : null}
    </>
  )
}

function WindowRow({ window, now }: { window: UsageWindow; now: number }) {
  const theme = useTheme()
  const color = toneColor(theme, window.usedPercent, theme.text)
  const reset = resetText(window, now)
  return (
    <View style={styles.window}>
      <View style={styles.windowHead}>
        <Text style={[type.secondary, { color: theme.text }]}>{windowName(window)}</Text>
        <Text style={[type.caption, styles.flex, { color: theme.text3 }]} numberOfLines={1}>{reset ? `· ${reset}` : ''}</Text>
        <Text style={[type.secondary, styles.percent, { color }]}>{usedText(window)}</Text>
      </View>
      <View style={[styles.track, { backgroundColor: theme.raised }]}>
        <View style={[styles.fill, { width: `${Math.min(100, Math.max(2, window.usedPercent))}%`, backgroundColor: toneColor(theme, window.usedPercent, theme.success) }]} />
      </View>
    </View>
  )
}

function QuotaCard({ usage, now }: { usage: AgentUsage; now: number }) {
  const theme = useTheme()
  const stale = usage.status === 'error' || now - usage.updatedAt > QUOTA_STALE_MS
  const [spending, setSpending] = useState<Spending | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const spend = async (requestId: string, creditId?: string) => {
    setSpending({ phase: 'pending', creditId, requestId })
    try {
      const outcome = await spendResetCredit(usage.agent, requestId, creditId, usageAccount(usage))
      if (mounted.current) setSpending({ phase: 'done', outcome })
    } catch (error) {
      if (mounted.current) setSpending({ phase: 'failed', creditId, requestId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const showCredits = usage.resetCredits && (usage.resetCredits.available > 0 || usage.resetCredits.blockedBy || spending)
  return (
    <Card>
      <View style={styles.cardHead}>
        <AgentAvatar agent={usage.agent} size={28} />
        <Text style={[type.rowTitle, { color: theme.text }]} numberOfLines={1}>{agentName(usage.agent)}</Text>
        <Text style={[type.caption, styles.flex, { color: theme.textMuted }]} numberOfLines={1}>{[usage.account === 'default' ? null : usage.account, usage.plan].filter(Boolean).join(' · ')}</Text>
        {stale ? <Text style={[type.caption, { color: theme.text3 }]}>{t('quotaUpdated', { when: ago(usage.updatedAt, now) })}</Text> : null}
      </View>
      {usage.windows.map((window) => <WindowRow key={`${window.kind}:${window.model ?? ''}`} window={window} now={now} />)}
      {showCredits ? (
        <ResetCreditSection
          usage={usage}
          credits={usage.resetCredits!}
          now={now}
          separated={usage.windows.length > 0}
          spending={spending}
          onSpend={(requestId, creditId) => void spend(requestId, creditId)}
          onChange={setSpending}
        />
      ) : null}
    </Card>
  )
}

function ProviderPlanCard({ provider, planUsage, now }: { provider: ModelProvider; planUsage: ProviderPlanUsage; now: number }) {
  const theme = useTheme()
  const stale = planUsage.status === 'error' || now - planUsage.updatedAt > QUOTA_STALE_MS
  const error = planErrorText(planUsage)
  return (
    <Card>
      <View style={styles.cardHead}>
        <Text style={[type.rowTitle, planUsage.plan ? styles.shrink : styles.flex, { color: theme.text }]} numberOfLines={1}>{provider.name}</Text>
        {planUsage.plan ? <Text style={[type.caption, styles.flex, { color: theme.textMuted }]} numberOfLines={1}>{planUsage.plan}</Text> : null}
        {stale && planUsage.windows.length > 0 ? <Text style={[type.caption, { color: theme.text3 }]}>{t('quotaUpdated', { when: ago(planUsage.updatedAt, now) })}</Text> : null}
      </View>
      {planUsage.windows.map((window) => <WindowRow key={`${window.kind}:${window.model ?? ''}`} window={window} now={now} />)}
      {error ? <Text style={[type.caption, { color: theme.danger }]}>{error}</Text> : null}
    </Card>
  )
}

// Every agent and provider the computer has a reading for.
export function QuotaCards({ usage, now, providers }: { usage: readonly AgentUsage[] | null; now: number; providers: readonly ModelProvider[] }) {
  const read = (usage ?? []).filter(hasAgentQuotaCard)
  const shownProviders = quotaProviders(providers)
  const theme = useTheme()
  return <>{read.map((each) => <QuotaCard key={`${each.agent}:${each.account ?? ''}`} usage={each} now={now} />)}
    {shownProviders.map((provider) => hasPlanUsage(provider)
      ? <ProviderPlanCard key={provider.id} provider={provider} planUsage={provider.planUsage} now={now} />
      : <Card key={provider.id}>
        <Text style={[type.rowTitle, { color: theme.text }]}>{provider.name}</Text>
        {newApiQuotaText(provider.newApiQuota, locale === 'zh').map((line) =>
          <Text key={line} style={[type.secondary, { color: theme.textMuted }]}>{line}</Text>)}
      </Card>)}</>
}

export function QuotaScreen({ target }: { target: string }) {
  const usage = useSession((s) => s.usage)
  const now = useNow()
  const providers = quotaProviders(useSession((s) => s.providers)).filter((p) => 'provider/' + p.id === target)
  return <Screen title={t('quota')} onBack={() => pop()}>
    <QuotaCards usage={usage?.filter((row) => [row.agent, usageAccount(row)].join('/') === target) ?? []} now={now} providers={providers} />
  </Screen>
}

export function QuotaWarning({ text }: { text: string }) {
  const theme = useTheme()
  return (
    <View style={[styles.warning, { backgroundColor: theme.dangerSoft }]} accessibilityLiveRegion="polite">
      <Text style={[type.secondary, { color: theme.danger }]}>{text}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 10, borderRadius: radius.pill, maxWidth: '100%' },
  percent: { fontWeight: '600' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  window: { gap: 7 },
  windowHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  track: { height: 5, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: 5, borderRadius: radius.pill },
  credits: { gap: space.sm },
  creditsTitle: { fontWeight: '600' },
  creditItem: { gap: space.xs },
  creditRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  creditText: { flex: 1, gap: 2 },
  spendSteps: { gap: space.sm, paddingTop: space.xs },
  spendPending: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.xs },
  spendActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  compactButton: { minHeight: 32, paddingHorizontal: 12, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  compactButtonText: { fontWeight: '600' },
  warning: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }
})

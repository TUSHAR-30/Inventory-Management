import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import type { Health, ReindexJob } from '../api'
import { OwnerAccountCard } from '../components/OwnerAccountCard'
import { ReceiptSharingCard } from '../components/ReceiptSharingCard'
import { ShopDetailsForm } from '../components/ShopDetailsForm'
import { Button, Card, ErrorBox, PageTitle, Spinner } from '../components/ui'

export default function SettingsPage() {
  const [health, setHealth] = useState<Health | null>(null)
  const [job, setJob] = useState<ReindexJob | null>(null)
  const [error, setError] = useState('')

  const refresh = () => {
    api.health().then(setHealth).catch((e) => setError(e.message))
    api.reindexStatus().then(setJob).catch(() => {})
  }
  useEffect(refresh, [])

  // Poll while a reindex is running.
  useEffect(() => {
    if (job?.state !== 'running') return
    const timer = setInterval(() => {
      api.reindexStatus().then((j) => {
        setJob(j)
        if (j.state !== 'running') api.health().then(setHealth)
      })
    }, 3000)
    return () => clearInterval(timer)
  }, [job?.state])

  async function startReindex() {
    if (!confirm('Re-analyse every product photo? This takes around 15 minutes. Scanning keeps working meanwhile.')) return
    try {
      setJob(await api.startReindex())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const pct = job && job.total ? Math.round((job.done / job.total) * 100) : 0

  return (
    <div className="space-y-4">
      <PageTitle>Settings</PageTitle>
      {error && <ErrorBox>{error}</ErrorBox>}

      <ShopDetailsForm />

      <Link to="/settings/gallery" className="block">
        <Card className="flex items-center gap-3 transition hover:ring-brand-600">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-800/30 dark:text-brand-500">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m21 15-5-5-8 9" />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Shop gallery</span>
            <span className="block text-sm text-stone-500">Photos of your shop for customers</span>
          </span>
          <span aria-hidden className="text-stone-400">→</span>
        </Card>
      </Link>

      <OwnerAccountCard />

      <ReceiptSharingCard />

      <Card>
        <p className="mb-3 font-semibold">System status</p>
        {!health ? (
          <Spinner className="size-5 text-brand-700" />
        ) : (
          <dl className="grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-stone-500">Status</dt>
            <dd className={health.status === 'healthy' ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'font-medium text-amber-700'}>
              {health.status === 'healthy' ? 'Healthy' : `Needs reindex (${health.products_needing_reindex} products)`}
            </dd>
            <dt className="text-stone-500">Products</dt>
            <dd>{health.products}</dd>
            <dt className="text-stone-500">AI model</dt>
            <dd>{health.ai_engine}</dd>
            <dt className="text-stone-500">Match threshold</dt>
            <dd>{Math.round(health.match_threshold * 100)}% similarity</dd>
            <dt className="text-stone-500">“Not sure” margin</dt>
            <dd>{Math.round(health.ambiguity_margin * 100)}% between top two</dd>
          </dl>
        )}
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="font-semibold">Rebuild recognition data</p>
          <p className="text-sm text-stone-500">
            Re-analyses every stored photo and imports new folders from <code>backend/public/PRODUCTS</code>.
            Only needed after changing the AI model or adding photos to folders by hand.
          </p>
        </div>

        {job?.state === 'running' && (
          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span>Analysing photos…</span>
              <span className="tabular-nums">{job.done}/{job.total || '?'}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
              <div className="h-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        {job?.state === 'finished' && job.summary && (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">
            ✓ Finished {job.finished_at ? new Date(job.finished_at).toLocaleString() : ''}: {job.summary.reembedded} photos analysed
            {job.summary.imported.length > 0 && `, imported ${job.summary.imported.join(', ')}`}
            {job.summary.missing_files.length > 0 && `, ${job.summary.missing_files.length} missing files removed`}
            {job.summary.failed.length > 0 && `, ${job.summary.failed.length} failed`}.
          </p>
        )}
        {job?.state === 'failed' && <ErrorBox>Reindex failed: {job.error}</ErrorBox>}

        <Button variant="secondary" disabled={job?.state === 'running'} onClick={startReindex}>
          {job?.state === 'running' ? 'Running…' : 'Start reindex'}
        </Button>
      </Card>

      <p className="text-center text-xs text-stone-400">
        API docs: <a className="underline" href="/docs" target="_blank" rel="noreferrer">/docs</a>
      </p>
    </div>
  )
}

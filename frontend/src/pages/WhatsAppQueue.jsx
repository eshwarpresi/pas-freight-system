import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Check, X, Pencil, RotateCcw, Loader2, AlertCircle, Clock } from 'lucide-react'
import api from '../lib/api'
import { useToast } from '../components/Toast'

const TABS = [
  { key: 'PENDING_APPROVAL', label: 'Waiting for approval' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'SENT', label: 'Sent' },
  { key: 'FAILED', label: 'Failed' },
  { key: 'SKIPPED', label: 'Skipped' },
]

const EVENT_LABELS = {
  NOMINATED: 'Nominated', BOOKED: 'Booked', PICKED_UP: 'Picked up', PRE_ALERTS: 'Pre-alert sent',
  BOE_FILED: 'BOE filed', SB_FILED: 'Shipping Bill filed', CUSTOMS_CLEARED: 'Customs cleared',
  LEO_DONE: 'LEO done', HANDED_OVER: 'Handed over', DELIVERED: 'Delivered', INVOICE_SENT: 'Invoice sent',
}

const EMPTY_TEXT = {
  PENDING_APPROVAL: 'Nothing is waiting. Messages appear here when a shipment with WhatsApp updates switched on reaches a new stage.',
  APPROVED: 'No approved messages are waiting to be sent.',
  SENT: 'No message has been sent yet.',
  FAILED: 'No failed messages.',
  SKIPPED: 'No skipped messages.',
}

function showNumber(n) {
  const s = String(n || '')
  return s.length === 12 && s.startsWith('91') ? `+91 ${s.slice(2, 7)} ${s.slice(7)}` : `+${s}`
}

function timeAgo(date) {
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

function MessageRow({ row, status, busy, onApprove, onSkip, onRetry, onEdit }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(row.body)
  const canEdit = ['PENDING_APPROVAL', 'APPROVED', 'FAILED'].includes(row.status)

  const save = async () => {
    const next = text.trim()
    if (!next) return
    if (next === row.body) { setEditing(false); return }
    const ok = await onEdit(row.id, next)
    if (ok) setEditing(false)
  }

  return (
    <li className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/shipment/${row.shipmentId}`} className="text-sm font-bold text-[var(--text-primary)] underline underline-offset-2 decoration-[var(--route)] decoration-2">{row.refNo}</Link>
            <span className="tag !text-[11px] bg-[var(--route-soft)] text-[var(--route-ink)] border border-[var(--route-line)]">{EVENT_LABELS[row.event] || row.event}</span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1">{row.customerName ? `${row.customerName} · ` : ''}{showNumber(row.toNumber)}</p>
        </div>
        <span className="text-xs text-[var(--text-muted)]">{row.status === 'SENT' && row.sentAt ? `Sent ${timeAgo(row.sentAt)}` : `Queued ${timeAgo(row.createdAt)}`}</span>
      </div>

      {editing ? (
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10} maxLength={1000}
          className="mt-3 w-full px-3 py-2 border border-[var(--input-focus)] rounded-lg text-sm bg-[var(--input-bg)] text-[var(--text-primary)] outline-none" />
      ) : (
        <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm text-[var(--text-primary)] bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-xl px-3.5 py-3">{row.body || 'No message text (this stage was not sent)'}</pre>
      )}

      {row.error && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />{row.error}
        </p>
      )}

      {(status === 'PENDING_APPROVAL' || status === 'FAILED' || status === 'APPROVED') && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <button onClick={save} disabled={busy || !text.trim()} className="btn btn-primary min-h-[40px]">{busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Save text</button>
              <button onClick={() => { setText(row.body); setEditing(false) }} className="btn btn-secondary min-h-[40px]">Cancel</button>
            </>
          ) : (
            <>
              {status === 'PENDING_APPROVAL' && <button onClick={() => onApprove([row.id])} disabled={busy} className="btn btn-primary min-h-[40px]"><Check size={15} /> Approve</button>}
              {status === 'FAILED' && <button onClick={() => onRetry([row.id])} disabled={busy} className="btn btn-primary min-h-[40px]"><RotateCcw size={15} /> Try again</button>}
              {canEdit && <button onClick={() => setEditing(true)} disabled={busy} className="btn btn-secondary min-h-[40px]"><Pencil size={15} /> Edit</button>}
              <button onClick={() => onSkip([row.id])} disabled={busy} className="btn btn-secondary min-h-[40px]"><X size={15} /> Skip</button>
            </>
          )}
        </div>
      )}
    </li>
  )
}

export default function WhatsAppQueue() {
  const { addToast } = useToast()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState('PENDING_APPROVAL')

  const { data, isLoading, error } = useQuery({
    queryKey: ['whatsapp', status],
    queryFn: async () => { const r = await api.get('/freight/whatsapp/messages', { params: { status } }); return r.data.data },
    refetchInterval: 30000,
    retry: 0,
  })
  const rows = data?.rows || []
  const counts = data?.counts || {}

  const act = useMutation({
    mutationFn: async ({ call }) => call(),
    onSuccess: (res, { done }) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp'] })
      if (done) addToast(done(res?.data?.data || {}), 'success')
    },
    onError: (e) => addToast(e.response?.data?.message || 'Something went wrong. Please try again.', 'error'),
  })

  const approve = (ids) => act.mutate({ call: () => api.post('/freight/whatsapp/messages/approve', { ids }), done: (d) => `${d.approved || 0} message${d.approved === 1 ? '' : 's'} approved` })
  const approveAll = () => {
    if (!window.confirm(`Approve all ${rows.length} waiting messages? They will be sent to customers.`)) return
    act.mutate({ call: () => api.post('/freight/whatsapp/messages/approve', { all: true }), done: (d) => `${d.approved || 0} messages approved` })
  }
  const skip = (ids) => act.mutate({ call: () => api.post('/freight/whatsapp/messages/skip', { ids }), done: () => 'Skipped' })
  const retry = (ids) => act.mutate({ call: () => api.post('/freight/whatsapp/messages/retry', { ids }), done: () => 'Queued again' })
  const edit = async (id, body) => {
    try {
      await act.mutateAsync({ call: () => api.put(`/freight/whatsapp/messages/${id}`, { body }), done: () => 'Message text saved' })
      return true
    } catch { return false }
  }

  const denied = error?.response?.status === 403

  return (
    <div className="max-w-4xl mx-auto space-y-4 animate-fade-in">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-[var(--route-soft)] text-[var(--route)] flex items-center justify-center flex-shrink-0"><MessageCircle size={20} /></span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-[var(--text-primary)]">WhatsApp Updates</h1>
            <p className="text-xs text-[var(--text-secondary)]">Customer messages prepared from shipment stages. Check them, then approve.</p>
          </div>
        </div>
        {status === 'PENDING_APPROVAL' && rows.length > 1 && !denied && (
          <button onClick={approveAll} disabled={act.isPending} className="btn btn-primary min-h-[44px]"><Check size={16} /> Approve all {rows.length}</button>
        )}
      </header>

      <div role="tablist" aria-label="Message status" className="flex gap-1.5 overflow-x-auto">
        {TABS.map((t) => {
          const active = status === t.key
          const n = counts[t.key] || 0
          return (
            <button key={t.key} role="tab" aria-selected={active} onClick={() => setStatus(t.key)}
              className={`flex items-center gap-2 px-4 min-h-[42px] rounded-xl text-sm font-semibold whitespace-nowrap flex-shrink-0 border ${active ? 'bg-[var(--bg-primary)] border-[var(--route)] text-[var(--text-primary)]' : 'bg-[var(--bg-tertiary)] border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>
              {t.label}
              <span className={`px-1.5 rounded-full text-[11px] font-bold leading-5 ${active ? 'bg-[var(--route)] text-[var(--on-route)]' : 'bg-[var(--bg-secondary)] border border-[var(--border-color)]'}`}>{n}</span>
            </button>
          )
        })}
      </div>

      <p className="flex items-center gap-2 text-xs text-[var(--text-secondary)]"><Clock size={13} className="shrink-0" />Approved messages are sent between 9 AM and 7 PM, Monday to Saturday.</p>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true"><div className="skeleton h-40 rounded-2xl" /><div className="skeleton h-40 rounded-2xl" /></div>
      ) : denied ? (
        <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">Only admins can open this page.</div>
      ) : error ? (
        <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">Could not load the messages. Please refresh the page.</div>
      ) : rows.length === 0 ? (
        <div className="card p-10 text-center text-sm text-[var(--text-secondary)]">{EMPTY_TEXT[status]}</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <MessageRow key={row.id} row={row} status={status} busy={act.isPending} onApprove={approve} onSkip={skip} onRetry={retry} onEdit={edit} />
          ))}
        </ul>
      )}
    </div>
  )
}
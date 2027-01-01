import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Check, CheckCheck, X, Pencil, RotateCcw, Loader2, AlertCircle, Clock, Send, Users, ChevronDown, ChevronUp } from 'lucide-react'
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
  ENQUIRY_RECEIVED: 'Enquiry received', QUOTATION_SHARED: 'Quotation shared', SCHEDULED: 'Schedule confirmed',
  DO_COLLECTED: 'DO collected', GATE_PASS: 'Gate pass issued',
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

const INPUT = 'w-full px-3 py-2 border border-[var(--border-color)] rounded-lg text-sm bg-[var(--input-bg)] text-[var(--text-primary)] outline-none focus:border-[var(--input-focus)]'

const MODES = {
  off: { label: 'Off', text: 'WhatsApp is switched off. Nothing is prepared or sent.' },
  test: { label: 'Test', text: 'Test mode. Only the test box below sends. Shipment updates are not prepared yet.' },
  approval: { label: 'Approval', text: 'Approval mode. Each customer message waits here until you approve it.' },
  live: { label: 'Live', text: 'Live. Customer messages are approved automatically and sent within sending hours.' },
}

const DELIVERY = {
  sent: { label: 'Sent', cls: 'text-[var(--text-secondary)]' },
  delivered: { label: 'Delivered', cls: 'text-[var(--text-secondary)]' },
  read: { label: 'Read', cls: 'text-[var(--route-ink)]' },
  failed: { label: 'Not delivered', cls: 'text-[var(--text-secondary)]' },
}

function DeliveryTag({ state }) {
  const d = DELIVERY[state]
  if (!d) return null
  const Icon = state === 'read' || state === 'delivered' ? CheckCheck : state === 'failed' ? AlertCircle : Check
  return <span className={`inline-flex items-center gap-1 text-xs font-semibold ${d.cls}`}><Icon size={13} />{d.label}</span>
}

function ModeBar({ info }) {
  if (!info) return null
  const m = MODES[info.mode] || MODES.off
  return (
    <div className="card p-3.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="tag !text-[11px] bg-[var(--route-soft)] text-[var(--route-ink)] border border-[var(--route-line)]">{m.label}</span>
      <p className="text-xs text-[var(--text-secondary)] flex-1 min-w-[200px]">{m.text}</p>
      {!info.configured && (
        <p className="w-full flex items-start gap-1.5 text-xs text-[var(--text-secondary)]"><AlertCircle size={13} className="mt-0.5 shrink-0" />Not connected to Meta yet: the token or phone number ID is missing in Render.</p>
      )}
    </div>
  )
}

function TestBox({ info }) {
  const { addToast } = useToast()
  const queryClient = useQueryClient()
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')

  const recent = useQuery({
    queryKey: ['whatsapp-tests'],
    queryFn: async () => (await api.get('/whatsapp/test/recent')).data.data,
    refetchInterval: 15000,
    retry: 0,
  })

  const send = useMutation({
    mutationFn: async () => api.post('/whatsapp/test', { number, name }),
    onSuccess: () => {
      addToast('Test message sent. It reaches the phone in a few seconds.', 'success')
      setNumber('')
      queryClient.invalidateQueries({ queryKey: ['whatsapp-tests'] })
    },
    onError: (e) => addToast(e.response?.data?.message || 'Could not send the test message.', 'error'),
  })

  const off = !info || info.mode === 'off' || !info.configured
  const ready = number.replace(/\D/g, '').length >= 10

  return (
    <section className="card p-4">
      <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2"><Send size={15} />Send a test message</h2>
      <p className="text-xs text-[var(--text-secondary)] mt-1">Sends the approved customer message once, with sample shipment details marked TEST-0001, to the number you type. Nothing is saved on any shipment.</p>
      <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (ready && !off) send.mutate() }}>
        <input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="tel" placeholder="WhatsApp number, e.g. 98450 12345" aria-label="WhatsApp number" className={INPUT} />
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name in the message (optional)" aria-label="Name in the message" className={INPUT} />
        <button type="submit" disabled={off || !ready || send.isPending} className="btn btn-primary min-h-[40px]">
          {send.isPending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Send test
        </button>
      </form>
      {off && <p className="mt-2 text-xs text-[var(--text-secondary)]">Switch WHATSAPP_MODE to test in Render (and connect Meta) to use this.</p>}
      {recent.data && recent.data.length > 0 && (
        <ul className="mt-3 space-y-1">
          {recent.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-[var(--text-secondary)]">
              <span>{showNumber(t.toNumber)} · {timeAgo(t.createdAt)}</span>
              <span className="flex items-center gap-2">
                <DeliveryTag state={t.deliveryState} />
                {t.error && <span title={t.error} className="truncate max-w-[260px]">{t.error}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const TEAM_ROWS = [
  { key: 'FF', label: 'Freight Forwarding team', note: 'Nomination, booking, pickup, pre-alert, delivery' },
  { key: 'CHA', label: 'Customs (CHA) team', note: 'Bill of Entry, Shipping Bill, customs clearance, LEO, hand-over' },
  { key: 'ACCOUNTS', label: 'Accounts team', note: 'Invoice' },
]

function TeamContacts() {
  const { addToast } = useToast()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({})

  const { data } = useQuery({
    queryKey: ['whatsapp-contacts'],
    queryFn: async () => (await api.get('/whatsapp/contacts')).data.data,
    retry: 0,
  })
  useEffect(() => { if (data) setForm(data) }, [data])

  const save = useMutation({
    mutationFn: async () => api.put('/whatsapp/contacts', form),
    onSuccess: () => { addToast('Team contacts saved', 'success'); queryClient.invalidateQueries({ queryKey: ['whatsapp-contacts'] }) },
    onError: (e) => addToast(e.response?.data?.message || 'Could not save the team contacts.', 'error'),
  })

  const set = (team, field, value) => setForm((f) => ({ ...f, [team]: { ...(f[team] || {}), [field]: value } }))

  return (
    <section className="card p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center justify-between gap-3 text-left">
        <span className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2"><Users size={15} />Team contacts shown to customers</span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-[var(--text-secondary)]">Every customer message ends with the phone and email of the team that handles that stage.</p>
          {TEAM_ROWS.map((t) => (
            <div key={t.key}>
              <p className="text-xs font-semibold text-[var(--text-primary)]">{t.label} <span className="font-normal text-[var(--text-muted)]">· {t.note}</span></p>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <input value={form[t.key]?.phone || ''} onChange={(e) => set(t.key, 'phone', e.target.value)} inputMode="tel" placeholder="Phone" aria-label={`${t.label} phone`} className={INPUT} />
                <input value={form[t.key]?.email || ''} onChange={(e) => set(t.key, 'email', e.target.value)} type="email" placeholder="Email" aria-label={`${t.label} email`} className={INPUT} />
              </div>
            </div>
          ))}
          <button onClick={() => save.mutate()} disabled={save.isPending} className="btn btn-primary min-h-[40px]">
            {save.isPending ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Save contacts
          </button>
        </div>
      )}
    </section>
  )
}

function MessageRow({ row, status, busy, onApprove, onSkip, onRetry, onEdit }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(row.body)
  // Messages made from the approved WhatsApp template have fixed wording, so they cannot be edited.
  const canEdit = !row.vars && ['PENDING_APPROVAL', 'APPROVED', 'FAILED'].includes(row.status)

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
        <span className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          {row.status === 'SENT' && <DeliveryTag state={row.deliveryState} />}
          {row.status === 'SENT' && row.sentAt ? `Sent ${timeAgo(row.sentAt)}` : `Queued ${timeAgo(row.createdAt)}`}
        </span>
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
  const info = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: async () => (await api.get('/whatsapp/status')).data.data,
    refetchInterval: 60000,
    retry: 0,
  }).data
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

      {!denied && <ModeBar info={info} />}
      {!denied && <TestBox info={info} />}
      {!denied && <TeamContacts />}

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
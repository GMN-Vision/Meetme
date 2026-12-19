"use client"
import { Skeleton } from '@/components/ui/skeleton';
import { useEffect, useRef, useState } from 'react'
import { readApiResponse } from '@/lib/api-response'
import { Download, Upload, Trash2, FileText, Music2, Video, Image as ImageIcon, Presentation, ExternalLink } from 'lucide-react'
import FileAllowance, { useFileAllowance } from './FileAllowance'
import { uploadSharedFile, formatFileBytes } from '@/lib/file-upload-client'
import { JITSI_PRESENT_EVENT } from '@/lib/jitsi-features'
import { getPresentationKind, PREVIEW_TYPES, sharedFileExtension } from '@/lib/shared-file-types'
import { HoverBorderGradient } from '@/components/ui/hover-border-gradient'
import { PdfFilePreview } from '@/components/PresentationPages'
import UpgradeCallout, { isPlanUpgradeError } from '@/components/UpgradeCallout'
import { requestMeetingApproval, waitForMeetingApproval } from '@/lib/meeting-approval-client'
import SharedFileNotifications from '@/components/SharedFileNotifications'

type SharedFileItem = { name: string; path: string }
type FileSnapshot = { files: SharedFileItem[]; legacyAvailable: boolean }

export default function FileShare({
  meetingId,
  scopeId,
  scopeType = 'meeting',
  title = 'Meeting Files',
  className,
  presentationEnabled = false,
  participantKey = '',
  noteOwner = '',
  showHeader = true,
  isHost = false,
  filesOpen = false,
  onUnreadChange,
  api,
}: {
  meetingId?: string
  scopeId?: string
  scopeType?: 'meeting'
  title?: string
  className?: string
  presentationEnabled?: boolean
  participantKey?: string
  noteOwner?: string
  showHeader?: boolean
  isHost?: boolean
  filesOpen?: boolean
  api?: { executeCommand: (...args: string[]) => void; addEventListener: (event: string, cb: (event: any) => void) => void; removeListener?: (event: string, cb: (event: any) => void) => void }
  onUnreadChange?: (count: number) => void
}) {
  const [snapshot, setSnapshot] = useState<FileSnapshot | null>(null)
  const [syncNotice, setSyncNotice] = useState('')
  const [selected, setSelected] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [awaitingApproval, setAwaitingApproval] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const uploadController = useRef<AbortController | null>(null)
  const quickUploadInput = useRef<HTMLInputElement | null>(null)
  const [progress, setProgress] = useState(0)
  const allowance = useFileAllowance()
  const [notice, setNotice] = useState('')
  const [upgradeReason, setUpgradeReason] = useState('')
  const [loadingList, setLoadingList] = useState(false)
  const [previewPath, setPreviewPath] = useState('')
  const resolvedScopeId = scopeId || meetingId || ''
  const isReady = Boolean(resolvedScopeId)
  const refreshFiles = useRef<(force?: boolean) => Promise<void>>(async () => {})
  const files = snapshot?.files ?? []

  useEffect(() => {
    setSnapshot(null)
    setSyncNotice('')
    setLoadingList(false)
    if (!resolvedScopeId) return
    const query = new URLSearchParams({ scopeType, scopeId: resolvedScopeId })
    let request: AbortController | null = null
    let stopped = false

    const fetchFiles = async (force = false) => {
      if (stopped || (request && !force)) return
      request?.abort()
      const controller = new AbortController()
      request = controller
      const timeout = setTimeout(() => controller.abort(), 8000)
      setLoadingList(true)
      try {
        const res = await fetch(`/api/files/list?${query}`, { cache: 'no-store', signal: controller.signal })
        const data = await readApiResponse(res, 'Could not refresh shared files')
        if (!res.ok || !Array.isArray(data.files)) throw new Error('Invalid file list')
        if (stopped || request !== controller || controller.signal.aborted) return

        const next = new Map<string, SharedFileItem>()
        for (const file of data.files) {
          if (typeof file?.name === 'string' && file.name && typeof file.path === 'string' && file.path) next.set(file.path, file)
        }
        const legacyAvailable = data.legacyAvailable !== false
        setSnapshot(previous => {
          // An unavailable legacy source only omits its own entries. Keep the
          // last copy of those entries until a successful legacy list arrives.
          const visible = [...next.values()]
          if (!legacyAvailable) {
            for (const file of previous?.files ?? []) {
              if (!file.path.startsWith('local/') && !next.has(file.path)) visible.push(file)
            }
          }
          if (previous?.legacyAvailable === legacyAvailable && previous.files.length === visible.length &&
              previous.files.every((file, index) => file.path === visible[index].path && file.name === visible[index].name)) return previous
          return { files: visible, legacyAvailable }
        })
        setSyncNotice(typeof data.warning === 'string' ? data.warning : '')
      } catch {
        if (!stopped && request === controller) setSyncNotice('Files could not be refreshed. Retrying automatically…')
      } finally {
        clearTimeout(timeout)
        if (!stopped && request === controller) {
          request = null
          setLoadingList(false)
        }
      }
    }

    const refresh = () => { void fetchFiles() }
    const onVisibilityChange = () => { if (document.visibilityState === 'visible') refresh() }
    refreshFiles.current = fetchFiles
    refresh()
    const interval = window.setInterval(refresh, 3000)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stopped = true
      request?.abort()
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [resolvedScopeId, scopeType])

  useEffect(() => {
    const changed = (event: { eventData?: { text?: string } }) => {
      if (event.eventData?.text === 'melanam:files-changed') void refreshFiles.current(true)
    }
    api?.addEventListener('endpointTextMessageReceived', changed)
    return () => api?.removeListener?.('endpointTextMessageReceived', changed)
  }, [api])

  const notifyPeers = () => {
    try { api?.executeCommand('sendEndpointTextMessage', '', 'melanam:files-changed') }
    catch { /* File listing also reconciles on its regular poll. */ }
  }

  useEffect(() => { if (filesOpen) void refreshFiles.current() }, [filesOpen])
  useEffect(() => () => uploadController.current?.abort(), [resolvedScopeId])

  const handleUpload = async (pickedFile?: File) => {
    if (uploadController.current) return
    const fileToUpload = pickedFile || selected
    setUpgradeReason('')
    if (!fileToUpload || !resolvedScopeId) {
      setNotice('Select a file first')
      return
    }
    if (!allowance.limits) {
      if (isPlanUpgradeError(allowance.error)) setUpgradeReason(allowance.error)
      else setNotice(allowance.error || 'Wait for your upload allowance to load')
      return
    }
    if (fileToUpload.size > allowance.limits.availableFileBytes) {
      setUpgradeReason('This file exceeds your current upload allowance of ' + formatFileBytes(allowance.limits.availableFileBytes) + '. Choose a higher plan for larger files or more storage.')
      return
    }
    const controller = new AbortController()
    uploadController.current = controller
    setCancelling(false)
    setProgress(0)
    let startedUpload = false
    try {
      let approvalId = ''
      if (presentationEnabled && !isHost && meetingId) {
        setAwaitingApproval(true)
        setNotice('Waiting for the host to approve this file.')
        approvalId = await requestMeetingApproval(meetingId, 'file', { name: fileToUpload.name, size: fileToUpload.size }, noteOwner, controller.signal)
        await waitForMeetingApproval(meetingId, approvalId, controller.signal)
        setAwaitingApproval(false)
      }
      startedUpload = true
      setNotice('')
      setUploading(true)
      await uploadSharedFile(fileToUpload, resolvedScopeId, setProgress, controller.signal, approvalId)
      setSelected(null)
      setUpgradeReason('')
      notifyPeers()
      setNotice('File shared with everyone in this room')
      void refreshFiles.current(true)
    } catch (err) {
      if (controller.signal.aborted && (err as Error)?.name === 'AbortError') {
        setNotice('Upload cancelled')
      } else if (!startedUpload) {
        setNotice(err instanceof Error ? err.message : 'Could not get host approval.')
      } else {
        console.error('[FileShare] Upload error:', err)
        const message = err instanceof Error ? err.message : String(err)
        if (isPlanUpgradeError(message)) setUpgradeReason(message)
        else setNotice('Upload error: ' + message)
      }
    } finally {
      if (startedUpload) void allowance.refresh()
      uploadController.current = null
      setAwaitingApproval(false)
      setUploading(false)
      setCancelling(false)
    }
  }

  const handleDelete = async (path: string) => {
    try {
      const res = await fetch('/api/files/delete', {
        method: 'DELETE',
        body: JSON.stringify({ path }),
        headers: { 'Content-Type': 'application/json' },
      })
      if (res.status !== 404) await readApiResponse(res, 'Could not delete the file')
      notifyPeers()
      setSnapshot(previous => previous && { ...previous, files: previous.files.filter(file => file.path !== path) })
      setPreviewPath(previous => previous === path ? '' : previous)
      setNotice('File deleted')
      void allowance.refresh()
      await refreshFiles.current(true)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not delete the file. Try again.')
      void refreshFiles.current(true)
    }
  }

  const getDownloadHref = (path: string) => {
    return `/api/files/download?path=${encodeURIComponent(path)}`
  }

  const previewFile = files.find(file => file.path === previewPath)
  const previewType = previewFile ? PREVIEW_TYPES[sharedFileExtension(previewFile.name)] : ''
  const previewUrl = previewFile ? `${getDownloadHref(previewFile.path)}&preview=1` : ''
  const officePreviewUrl = previewFile && meetingId && participantKey ? `/present?${new URLSearchParams({ path: previewFile.path, name: previewFile.name, meetingId, participantKey, embedded: '1' })}` : ''
  const fileUpgradeReason = upgradeReason || (selected && allowance.limits && selected.size > allowance.limits.availableFileBytes
    ? `This file exceeds your current upload allowance of ${formatFileBytes(allowance.limits.availableFileBytes)}. Choose a higher plan for larger files or more storage.`
    : '')

  return (
    <div className={className || 'rounded-3xl border border-zinc-700/70 bg-gradient-to-br from-zinc-800 via-zinc-900 to-zinc-950 p-5'}>
      {onUnreadChange && <SharedFileNotifications key={resolvedScopeId} files={snapshot?.files ?? null} filesOpen={filesOpen} legacyAvailable={snapshot?.legacyAvailable ?? false} onUnreadChange={onUnreadChange} />}
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-white">Share File</span>
        <span className="text-xs text-zinc-400">{loadingList ? 'Syncing…' : `${files.length} files`}</span>
      </div>
      {showHeader && <div className="mb-5 flex items-start justify-between gap-3 border-b border-zinc-700/70 pb-4">
        <div className="min-w-0">
          <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-zinc-100"><FileText className="h-5 w-5" /></span>
          <h2 className="text-base font-semibold tracking-tight text-white">{title}</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-400">Files and previews shared in this room.</p>
        </div>
        <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-950/60 px-2.5 py-1 text-xs text-zinc-300">{loadingList ? 'Syncing...' : `${files.length} files`}</span>
      </div>}

      {notice ? (
        <div className="mb-3 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-2 text-xs text-zinc-300">
          {notice}
        </div>
      ) : null}
      {fileUpgradeReason && <div className="mb-3"><UpgradeCallout reason={fileUpgradeReason} /></div>}

      {syncNotice && <p className="mb-3 text-xs text-amber-300" role="status">{syncNotice}</p>}
      <div className="mb-3 flex min-h-10 flex-wrap items-center gap-2">
        <input ref={quickUploadInput} type="file" className="sr-only" tabIndex={-1} disabled={uploading || awaitingApproval} onChange={event => { setSelected(event.target.files?.[0] || null); setUpgradeReason(''); event.target.value = '' }} />
        <button type="button" onClick={() => quickUploadInput.current?.click()} disabled={uploading || awaitingApproval || !isReady} className="h-10 min-w-0 flex-1 truncate rounded-lg border border-zinc-700 px-3 text-left text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-60">{selected ? selected.name : 'Choose file'}</button>
        <HoverBorderGradient
          onClick={() => { void handleUpload() }}
          disabled={!selected || uploading || awaitingApproval || !isReady}
          className="shrink-0 gap-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Upload className="h-4 w-4" />
          {awaitingApproval ? 'Waiting for host…' : cancelling ? 'Cancelling…' : uploading ? uploadController.current ? `Uploading ${progress}%` : 'Finishing…' : 'Share'}
        </HoverBorderGradient>
        {uploading && <button type="button" onClick={() => { setCancelling(true); uploadController.current?.abort() }} disabled={cancelling || !uploadController.current} className="min-h-10 rounded-lg border border-zinc-600 px-3 text-sm text-zinc-100 hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-60">{cancelling ? 'Cancelling…' : 'Cancel upload'}</button>}
      </div>

      <ul className="space-y-2" aria-label="Share File">
        {files.map((f) => {
          const fileName = f.name.split('/').pop() || f.name
          const isPreviewOpen = previewPath === f.path
          return <li key={f.path} className={`rounded-lg border p-2 transition-colors ${isPreviewOpen ? 'border-zinc-500 bg-zinc-800/70' : 'border-zinc-800 bg-zinc-950/40 hover:border-zinc-600 hover:bg-zinc-900/70'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {PREVIEW_TYPES[sharedFileExtension(f.name)]?.startsWith('audio/') ? <Music2 className="h-4 w-4 shrink-0 text-sky-300" /> : PREVIEW_TYPES[sharedFileExtension(f.name)]?.startsWith('video/') ? <Video className="h-4 w-4 shrink-0 text-sky-300" /> : PREVIEW_TYPES[sharedFileExtension(f.name)]?.startsWith('image/') ? <ImageIcon className="h-4 w-4 shrink-0 text-sky-300" /> : getPresentationKind(f.name) === 'slides' ? <Presentation className="h-4 w-4 shrink-0 text-sky-300" /> : <FileText className="h-4 w-4 shrink-0 text-sky-300" />}
              <button type="button" onClick={() => setPreviewPath(path => path === f.path ? '' : f.path)} className="min-w-0 truncate text-left text-sm text-zinc-100 hover:text-white hover:underline" aria-expanded={isPreviewOpen}>
                {fileName}
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {presentationEnabled && meetingId && getPresentationKind(f.name) && (isHost || getPresentationKind(f.name) !== 'slides') && (
                <button type="button" onClick={async () => {
                  let approvalId = ''
                  if (!isHost) {
                    setNotice('Waiting for the host to approve this presentation.')
                    try {
                      approvalId = await requestMeetingApproval(meetingId, 'present', { path: f.path }, noteOwner)
                      await waitForMeetingApproval(meetingId, approvalId)
                    } catch (error: any) { setNotice(error?.message || 'Could not get host approval.'); return }
                  }
                  const detail = { meetingId, path: f.path, name: f.name, approvalId, message: '' }
                  const event = new CustomEvent(JITSI_PRESENT_EVENT, { cancelable: true, detail })
                  window.dispatchEvent(event)
                  setNotice(detail.message || (event.defaultPrevented ? 'Media sent to the Jitsi stage. Return to the meeting to control playback.' : 'Join the meeting before presenting this file.'))
                }} aria-label={isHost ? `Present ${f.name} in meeting` : `Request to present ${f.name} in meeting`} title={isHost ? 'Present' : 'Request to present'} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 text-zinc-100 transition hover:bg-zinc-800"><Presentation className="h-4 w-4" /></button>
              )}
              <a href={getDownloadHref(f.path)} target="_blank" rel="noreferrer" className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 sm:h-8 sm:w-8" title="Download" aria-label={`Download ${f.name}`}>
                <Download className="h-4 w-4" />
              </a>
              <button onClick={() => handleDelete(f.path)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-700 text-zinc-400 transition hover:border-rose-400/50 hover:bg-rose-500/10 hover:text-rose-300 sm:h-8 sm:w-8" title="Delete" aria-label={`Delete ${f.name}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
          {previewPath === f.path && previewFile && <div className="mt-3 overflow-hidden rounded-lg border border-white/10 bg-black/30 p-2">
            {previewType?.startsWith('image/') ? <img src={previewUrl} alt={f.name} className="max-h-52 w-full rounded object-contain" /> :
              previewType?.startsWith('audio/') ? <audio key={previewUrl} src={previewUrl} controls preload="metadata" className="w-full" /> :
              previewType?.startsWith('video/') ? <video key={previewUrl} src={previewUrl} controls preload="metadata" className="max-h-52 w-full rounded bg-black" /> :
              previewType === 'application/pdf' ? <PdfFilePreview url={previewUrl} /> :
              getPresentationKind(f.name) === 'html' ? <iframe sandbox="" src={previewUrl} title={`Preview ${f.name}`} className="h-48 w-full rounded bg-white sm:h-64" /> :
              officePreviewUrl && getPresentationKind(f.name) && (isHost || getPresentationKind(f.name) !== 'slides') ? <iframe src={officePreviewUrl} title={`Preview ${f.name}`} className="h-48 w-full rounded bg-white sm:h-64" /> :
              getPresentationKind(f.name) === 'slides' && !isHost ? <p className="px-2 py-3 text-xs text-zinc-400">The host can prepare and present this file in OmniEdit.</p> :
              <p className="px-2 py-3 text-xs text-zinc-400">Preview is unavailable for this format. Download the file to open it.</p>}
            <a href={getDownloadHref(f.path)} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-sky-300 hover:text-sky-200"><ExternalLink className="h-3 w-3" /> Open or download</a>
          </div>}
          </li>
        })}
      </ul>
      {!snapshot && loadingList && !syncNotice && <div role="status" aria-label="Loading shared files"><Skeleton className="h-12 w-full" /></div>}
      {snapshot && !files.length && !syncNotice && <p className="text-xs text-zinc-400">No files shared yet.</p>}
      <details className="mt-3 text-xs text-zinc-400">
        <summary className="cursor-pointer py-1 hover:text-zinc-200">Upload allowance</summary>
        <FileAllowance allowance={allowance} />
      </details>

    </div>
  )
}

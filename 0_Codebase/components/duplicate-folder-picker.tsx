'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, RefreshCw, Search, X } from 'lucide-react'
import { filterFolderTree, FolderTree, makeFolderTree } from '@/components/sort-workspace'

type DuplicateFolderPickerProps = {
  open: boolean
  destinationFolderName: string
  folders: string[]
  selectedFolder: string | null
  busy: boolean
  busyLabel?: string
  onSelect: (folder: string) => void
  onClose: () => void
  onScan: () => void
  onReorganizeAll: () => void
  error?: string
}

export function DuplicateFolderPicker({ open, destinationFolderName, folders, selectedFolder, busy, busyLabel = 'Starting scan…', onSelect, onClose, onScan, onReorganizeAll, error }: DuplicateFolderPickerProps) {
  const [confirmReorganize, setConfirmReorganize] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState('')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const tree = useMemo(() => makeFolderTree(folders), [folders])
  const filtered = useMemo(() => filterFolderTree(tree, search), [tree, search])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  useEffect(() => {
    if (!open) setConfirmReorganize(false)
  }, [open])

  const selectedPath = selectedFolder === '.'
    ? destinationFolderName
    : selectedFolder
      ? `${destinationFolderName}/${selectedFolder}`
      : ''

  return <dialog
    ref={dialogRef}
    aria-labelledby="duplicate-folder-title"
    onCancel={(event) => { event.preventDefault(); if (!busy && confirmReorganize) setConfirmReorganize(false); else if (!busy) onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}
    className={`${open ? 'flex' : 'hidden'} m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),42rem)] flex-col overflow-hidden rounded-xl workspace-glass p-0 text-[var(--workspace-foreground)] backdrop:bg-black/50 backdrop:backdrop-blur-sm`}
  >
    {confirmReorganize ? <div className="flex flex-col gap-4 p-5 sm:p-6">
      <div>
        <h2 id="duplicate-folder-title" className="text-base font-semibold">Reorganize all destination images?</h2>
        <p className="mt-2 text-sm leading-6 text-white/65">This scans {destinationFolderName} and every subfolder, then renames supported images in each folder to FolderName_N, oldest creation date first. File extensions are preserved; folders themselves are not renamed.</p>
        <p className="mt-2 text-xs leading-5 text-white/50">In File Explorer, sort by Date created (ascending), not Date; Date can use photo metadata. Files with the same creation time are ordered by name. Existing filenames will change; creation dates will not.</p>
        {error && <p role="alert" className="mt-3 text-sm text-[var(--workspace-accent-light)]">{error}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" autoFocus disabled={busy} onClick={() => setConfirmReorganize(false)} className="rounded-md border border-white/10 px-3.5 py-2.5 text-xs font-medium text-white/65 hover:bg-white/5 disabled:opacity-50">Cancel</button>
        <button type="button" disabled={busy} onClick={onReorganizeAll} className="rounded-md bg-[var(--workspace-accent)] px-4 py-2.5 text-xs font-semibold text-[var(--workspace-base)] hover:bg-[var(--workspace-accent-light)] disabled:opacity-40">{busy ? busyLabel : 'Reorganize all images'}</button>
      </div>
    </div> : <>
    <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
      <div className="flex items-start gap-3">
        <div className="rounded-lg border border-[var(--workspace-accent)]/20 bg-[var(--workspace-accent)]/10 p-2 text-[var(--workspace-accent)]"><FolderOpen size={18} aria-hidden="true" /></div>
        <div>
          <h2 id="duplicate-folder-title" className="text-base font-semibold">Choose a destination folder</h2>
          <p className="mt-1 max-w-lg text-xs leading-5 text-white/50">Rereads every supported image in this folder and its subfolders for exact duplicates. After scanning, images are renumbered by creation date within each folder; extensions are preserved. In File Explorer, sort by Date created, not Date.</p>
        </div>
      </div>
      <button type="button" onClick={onClose} aria-label="Close folder selection" className="rounded-md p-1.5 text-white/55 transition hover:bg-white/10 hover:text-white"><X size={16} /></button>
    </div>

    <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-5">
      <div className="mb-2 flex shrink-0 gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-white/10 bg-[var(--workspace-base)] px-2.5 py-2 text-white/45 focus-within:border-[var(--workspace-accent)]/60">
          <Search size={14} aria-hidden="true" />
          <span className="sr-only">Search destination folders</span>
          <input autoFocus={open} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search destination folders…" className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35" />
        </label>
        <button type="button" disabled={busy} onClick={() => setConfirmReorganize(true)} aria-label="Reorganize all destination images" title="Reorganize all destination images" className="rounded-md border border-white/10 px-2.5 text-white/65 transition hover:border-[var(--workspace-accent)]/40 hover:text-[var(--workspace-accent)] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[var(--workspace-accent)] disabled:opacity-40"><RefreshCw size={15} aria-hidden="true" /></button>
      </div>
      {error && <p role="alert" className="mb-2 text-xs text-[var(--workspace-accent-light)]">{error}</p>}

      <div className="min-h-40 flex-1 overflow-y-auto rounded-md border border-white/10 bg-[var(--workspace-base)] p-1.5">
        <button type="button" onClick={() => onSelect('.')} aria-pressed={selectedFolder === '.'} className={`mb-1 flex w-full items-center rounded px-2.5 py-2 text-left text-xs font-semibold transition ${selectedFolder === '.' ? 'bg-[var(--workspace-accent)]/15 text-[var(--workspace-accent-light)] ring-1 ring-[var(--workspace-accent)]/50' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
          {destinationFolderName}<span className="ml-2 text-[10px] font-normal text-white/40">scan all folders</span>
        </button>
        {filtered.nodes.length ? <FolderTree nodes={filtered.nodes} depth={0} expanded={new Set([...expandedFolders, ...filtered.expandedPaths])} setExpanded={setExpandedFolders} folder={selectedFolder ?? ''} setFolder={onSelect} /> : <p className="px-3 py-2 text-xs text-white/45">{search ? 'No folders match that search.' : 'No subfolders found. You can scan the destination root above.'}</p>}
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 truncate text-xs text-white/45">{selectedFolder === null ? 'Select a folder to continue.' : `Selected: ${selectedPath}`}</p>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-white/10 px-3.5 py-2.5 text-xs font-medium text-white/65 transition hover:bg-white/5">Cancel</button>
          <button type="button" disabled={selectedFolder === null || busy} onClick={onScan} className="rounded-md bg-[var(--workspace-accent)] px-4 py-2.5 text-xs font-semibold text-[var(--workspace-base)] transition hover:bg-[var(--workspace-accent-light)] disabled:cursor-not-allowed disabled:opacity-40">
            {busy ? busyLabel : selectedFolder === '.' ? 'Scan all folders' : 'Scan folder'}
          </button>
        </div>
      </div>
    </div>
    </>}
  </dialog>
}

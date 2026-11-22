import { NextRequest, NextResponse } from 'next/server'
import { deleteEmptyFolderWithin, deleteImage, ensureFolderWithin, markDuplicateHistory, moveImages, restoreAllStagedImages, type ImageScope } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'

const validScopes = new Set<ImageScope>(['sandbox', 'staged', 'destination'])
const isSafeId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && !id.includes('\0')

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { action?: string; scope?: ImageScope; id?: string; ids?: string[]; folder?: string; name?: string; historyScope?: ImageScope; historyId?: string }
    if (body.action === 'create-folder') {
      const name = body.name?.trim()
      if (!name || name.length > 80 || name === '.' || name === '..' || /[\\/\0]/.test(name)) return NextResponse.json({ error: 'Enter a valid folder name' }, { status: 400 })
      const parent = body.folder?.trim().replace(/^\/+|\/+$/g, '')
      const relative = parent ? `${parent}/${name}` : name
      await ensureFolderWithin('destination', relative)
      return NextResponse.json({ ok: true, folder: relative })
    }
    if (body.action === 'delete-folder') {
      if (typeof body.folder !== 'string') return NextResponse.json({ error: 'Choose a destination folder' }, { status: 400 })
      await deleteEmptyFolderWithin('destination', body.folder)
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'delete') {
      if (!body.scope || !validScopes.has(body.scope) || !isSafeId(body.id)) return NextResponse.json({ error: 'Invalid delete request' }, { status: 400 })
      if ((body.historyScope && !validScopes.has(body.historyScope)) || (body.historyId && !isSafeId(body.historyId))) return NextResponse.json({ error: 'Invalid history reference' }, { status: 400 })
      let stagedOriginalId: string | undefined
      let originalFolder = ''
      if (body.historyScope === 'sandbox' && body.historyId && body.historyId !== body.id) {
        originalFolder = body.historyId.includes('/') ? body.historyId.slice(0, body.historyId.lastIndexOf('/')) : ''
        const moved = await moveImages('sandbox', [body.historyId], 'staged')
        stagedOriginalId = moved[0].split(/[\\/]/).pop()
      }
      try {
        await deleteImage(body.scope, body.id)
      } catch (error) {
        if (stagedOriginalId) await moveImages('staged', [stagedOriginalId], 'sandbox', originalFolder).catch(() => undefined)
        throw error
      }
      if (stagedOriginalId) await markDuplicateHistory('staged', stagedOriginalId)
      else if (body.historyScope && body.historyId) await markDuplicateHistory(body.historyScope, body.historyId)
      return NextResponse.json({ ok: true, originalStaged: Boolean(stagedOriginalId) })
    }
    if (body.action === 'restore-all') {
      const moved = await restoreAllStagedImages()
      return NextResponse.json({ ok: true, moved: moved.length })
    }
    if (body.action === 'stage' || body.action === 'move') {
      const ids = Array.isArray(body.ids) ? [...new Set(body.ids)] : []
      if (!ids.length || ids.length > 100 || ids.some((id) => !isSafeId(id))) return NextResponse.json({ error: 'Select between 1 and 100 images' }, { status: 400 })
      const source: ImageScope = body.action === 'stage' ? 'sandbox' : 'staged'
      const target: ImageScope = body.action === 'stage' ? 'staged' : 'destination'
      if (body.action === 'move' && typeof body.folder !== 'string') return NextResponse.json({ error: 'Choose a destination folder' }, { status: 400 })
      const moved = await moveImages(source, ids, target, body.folder || '')
      return NextResponse.json({ ok: true, moved: moved.length })
    }
    return NextResponse.json({ error: 'Unknown operation' }, { status: 400 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'File operation failed'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

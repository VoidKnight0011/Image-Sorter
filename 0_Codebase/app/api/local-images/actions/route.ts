import { NextRequest, NextResponse } from 'next/server'
import { deleteEmptyFolderWithin, deleteImage, ensureFolderWithin, markDuplicateHistory, moveImages, type ImageScope } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'

const validScopes = new Set<ImageScope>(['sandbox', 'staged', 'destination'])
const isSafeId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && !id.includes('\0')

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { action?: string; scope?: ImageScope; sourceScope?: ImageScope; id?: string; ids?: string[]; folder?: string; name?: string }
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
    if (body.action === 'keep') {
      if (body.scope !== 'destination' || !isSafeId(body.id)) return NextResponse.json({ error: 'Invalid keep request' }, { status: 400 })
      await markDuplicateHistory('destination', body.id)
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'delete') {
      if (!body.scope || !validScopes.has(body.scope) || !isSafeId(body.id)) return NextResponse.json({ error: 'Invalid delete request' }, { status: 400 })
      await deleteImage(body.scope, body.id)
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'move') {
      const ids = Array.isArray(body.ids) ? [...new Set(body.ids)] : []
      const sourceScope = body.sourceScope === undefined ? 'sandbox' : body.sourceScope
      if (!['sandbox', 'destination'].includes(sourceScope as string)) return NextResponse.json({ error: 'Choose a valid source folder' }, { status: 400 })
      if (!ids.length || ids.length > 100 || ids.some((id) => !isSafeId(id))) return NextResponse.json({ error: 'Select between 1 and 100 images' }, { status: 400 })
      if (typeof body.folder !== 'string') return NextResponse.json({ error: 'Choose a destination folder' }, { status: 400 })
      const moved = await moveImages(sourceScope as 'sandbox' | 'destination', ids, 'destination', body.folder || '')
      return NextResponse.json({ ok: true, moved: moved.length })
    }
    return NextResponse.json({ error: 'Unknown operation' }, { status: 400 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'File operation failed'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

import path from 'path'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'

type ChunkLike = {
  type: 'chunk'
  fileName: string
  imports: string[]
  dynamicImports: string[]
  moduleIds: string[]
}

const ADMIN_DIALOG_MODULES = [
  'subscription-config-dialog.tsx',
  'subscription-delete-dialog.tsx',
  'subscription-form-dialog.tsx',
  'subscription-import-dialog.tsx',
  'subscription-reorder-dialog.tsx',
  'subscription-users-dialog.tsx',
] as const

function isChunk(item: { type: string }): item is ChunkLike {
  return item.type === 'chunk'
}

function collectStaticImportClosure(
  entryChunk: ChunkLike,
  chunksByFileName: Map<string, ChunkLike>
): ChunkLike[] {
  const visited = new Set<string>()
  const queue: ChunkLike[] = [entryChunk]
  const result: ChunkLike[] = []

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current || visited.has(current.fileName)) {
      continue
    }
    visited.add(current.fileName)
    result.push(current)

    for (const importedFile of current.imports) {
      const importedChunk = chunksByFileName.get(importedFile)
      if (importedChunk && !visited.has(importedChunk.fileName)) {
        queue.push(importedChunk)
      }
    }
  }

  return result
}

describe('subscription.index production bundle', () => {
  it('does not statically import @dnd-kit or any admin dialog modules', async () => {
    const projectRoot = path.resolve(__dirname, '../..')
    const buildOutput = await build({
      configFile: path.resolve(projectRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: {
        write: false,
        sourcemap: false,
      },
    })

    const outputs = Array.isArray(buildOutput) ? buildOutput : [buildOutput]
    const chunks: ChunkLike[] = []
    for (const output of outputs) {
      if ('output' in output && Array.isArray(output.output)) {
        for (const item of output.output) {
          if (isChunk(item)) {
            chunks.push(item)
          }
        }
      }
    }

    const chunksByFileName = new Map(
      chunks.map((chunk) => [chunk.fileName, chunk])
    )
    const subscriptionChunk = chunks.find(
      (chunk) =>
        chunk.fileName.includes('subscription.index-') &&
        chunk.fileName.endsWith('.js')
    )

    expect(subscriptionChunk).toBeDefined()
    if (!subscriptionChunk) {
      return
    }

    const staticChunks = collectStaticImportClosure(
      subscriptionChunk,
      chunksByFileName
    )
    const staticModuleIds = staticChunks.flatMap((chunk) =>
      chunk.moduleIds.map((id) => id.replace(/\\/g, '/'))
    )

    expect(staticModuleIds.filter((id) => id.includes('@dnd-kit'))).toEqual([])

    for (const dialogModule of ADMIN_DIALOG_MODULES) {
      expect(
        staticModuleIds.filter((id) => id.endsWith(`/${dialogModule}`))
      ).toEqual([])
    }

    const dynamicChunks = subscriptionChunk.dynamicImports
      .map((fileName) => chunksByFileName.get(fileName))
      .filter((chunk): chunk is ChunkLike => Boolean(chunk))
    const dynamicModuleIds = dynamicChunks.flatMap((chunk) =>
      chunk.moduleIds.map((id) => id.replace(/\\/g, '/'))
    )

    for (const dialogModule of ADMIN_DIALOG_MODULES) {
      expect(
        dynamicModuleIds.some((id) => id.endsWith(`/${dialogModule}`))
      ).toBe(true)
    }
  }, 60_000)
})

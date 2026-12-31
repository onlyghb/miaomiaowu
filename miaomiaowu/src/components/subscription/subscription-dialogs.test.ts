import { describe, expect, it } from 'vitest'
import { resolveDialogCloseDecision } from '@/hooks/use-guarded-dialog-close'
import {
  type SubscriptionFormValues,
  type SubscriptionImportValues,
  classifySubscriptionDeliveryMode,
  isSubscriptionFormDirty,
  isSubscriptionFormSaveBlockedByLookupError,
  isSubscriptionImportDirty,
  resolveConfigEditorState,
} from './subscription-dialog-guards'

describe('resolveDialogCloseDecision', () => {
  it('blocks dismissal while a mutation is pending regardless of dirty state', () => {
    expect(
      resolveDialogCloseDecision({ isDirty: false, isPending: true })
    ).toBe('block')
    expect(resolveDialogCloseDecision({ isDirty: true, isPending: true })).toBe(
      'block'
    )
  })

  it('requires confirmation when dirty and not pending', () => {
    expect(
      resolveDialogCloseDecision({ isDirty: true, isPending: false })
    ).toBe('confirm')
  })

  it('allows immediate close when clean and not pending', () => {
    expect(
      resolveDialogCloseDecision({ isDirty: false, isPending: false })
    ).toBe('close')
  })
})

describe('resolveConfigEditorState', () => {
  it('syncs automatically with incoming server content when clean', () => {
    const initial = resolveConfigEditorState('version: 1', null, null)
    expect(initial).toEqual({
      baselineContent: 'version: 1',
      content: 'version: 1',
      isDirty: false,
      hasServerUpdate: false,
      showStaleBanner: false,
    })

    const refetched = resolveConfigEditorState('version: 2', null, null)
    expect(refetched).toEqual({
      baselineContent: 'version: 2',
      content: 'version: 2',
      isDirty: false,
      hasServerUpdate: false,
      showStaleBanner: false,
    })
  })

  it('preserves unsaved edits across identical background refetches without showing stale banner', () => {
    const draft = { baseline: 'version: 1', content: 'version: 1\n# local' }
    const state = resolveConfigEditorState('version: 1', draft, null)

    expect(state.content).toBe('version: 1\n# local')
    expect(state.isDirty).toBe(true)
    expect(state.hasServerUpdate).toBe(false)
    expect(state.showStaleBanner).toBe(false)
  })

  it('keeps local edits and shows stale banner when server content changes while dirty', () => {
    const draft = { baseline: 'version: 1', content: 'version: 1\n# local' }
    const state = resolveConfigEditorState('version: 2', draft, null)

    expect(state.content).toBe('version: 1\n# local')
    expect(state.baselineContent).toBe('version: 1')
    expect(state.isDirty).toBe(true)
    expect(state.hasServerUpdate).toBe(true)
    expect(state.showStaleBanner).toBe(true)
  })

  it('hides stale banner after dismissal for the same server snapshot and re-shows on a newer snapshot', () => {
    const draft = { baseline: 'version: 1', content: 'version: 1\n# local' }

    const dismissed = resolveConfigEditorState(
      'version: 2',
      draft,
      'version: 2'
    )
    expect(dismissed.showStaleBanner).toBe(false)
    expect(dismissed.content).toBe('version: 1\n# local')

    const newerUpdate = resolveConfigEditorState(
      'version: 3',
      draft,
      'version: 2'
    )
    expect(newerUpdate.showStaleBanner).toBe(true)
    expect(newerUpdate.content).toBe('version: 1\n# local')
  })

  it('resets to latest server content after loading latest config', () => {
    const loaded = resolveConfigEditorState('version: 2', null, null)
    expect(loaded.content).toBe('version: 2')
    expect(loaded.isDirty).toBe(false)
    expect(loaded.showStaleBanner).toBe(false)
  })
})

describe('subscription form dirty and lookup error guards', () => {
  const baseForm: SubscriptionFormValues = {
    name: '主力订阅',
    description: '生产环境',
    filename: 'main.yaml',
    selectionMode: 'tags',
    selectedTags: ['HK', 'JP'],
    selectedNodeIds: [2, 1],
    templateFilename: 'singbox.json',
    expireAtLocal: '2027-01-01T00:00',
    trafficLimit: '500',
    customShortCode: 'vip01',
    rawOutput: false,
  }

  it('treats identical values and differently ordered tag/node selections as clean', () => {
    expect(
      isSubscriptionFormDirty(
        {
          ...baseForm,
          selectedTags: ['JP', 'HK'],
          selectedNodeIds: [1, 2],
        },
        baseForm
      )
    ).toBe(false)
  })

  it('detects unsaved changes across persisted form fields', () => {
    expect(
      isSubscriptionFormDirty({ ...baseForm, name: '新名称' }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty(
        { ...baseForm, templateFilename: '__none__' },
        baseForm
      )
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, selectionMode: 'all' }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty(
        { ...baseForm, selectedTags: ['HK', 'SG'] },
        baseForm
      )
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, selectedNodeIds: [1] }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, expireAtLocal: '' }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, trafficLimit: '' }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, trafficLimit: '1000' }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty({ ...baseForm, rawOutput: true }, baseForm)
    ).toBe(true)
    expect(
      isSubscriptionFormDirty(
        { ...baseForm, customShortCode: 'vip02' },
        baseForm
      )
    ).toBe(true)
  })

  it('classifies subscription delivery mode using runtime delivery precedence', () => {
    // raw_output wins even if dynamic rules are present
    expect(
      classifySubscriptionDeliveryMode({
        raw_output: true,
        all_nodes: true,
        template_filename: 'default.json',
        selected_tags: ['HK'],
      })
    ).toBe('raw')
    expect(classifySubscriptionDeliveryMode({ all_nodes: true })).toBe(
      'dynamic'
    )
    expect(
      classifySubscriptionDeliveryMode({ template_filename: 'tpl.JSON' })
    ).toBe('dynamic')
    expect(classifySubscriptionDeliveryMode({ selected_tags: ['HK'] })).toBe(
      'dynamic'
    )
    expect(classifySubscriptionDeliveryMode({ selected_node_ids: [1] })).toBe(
      'dynamic'
    )
    expect(
      classifySubscriptionDeliveryMode({
        raw_output: false,
        all_nodes: false,
        template_filename: '',
        selected_tags: [],
        selected_node_ids: [],
      })
    ).toBe('static')
  })

  it('blocks saving when current selection depends on a failed lookup', () => {
    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'tags',
        isNodesError: true,
        isTemplatesError: false,
      })
    ).toBe(true)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'nodes',
        isNodesError: true,
        isTemplatesError: false,
      })
    ).toBe(true)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'all',
        isNodesError: true,
        isTemplatesError: false,
      })
    ).toBe(false)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'static',
        isNodesError: true,
        isTemplatesError: false,
      })
    ).toBe(false)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'all',
        isNodesError: false,
        isTemplatesError: true,
      })
    ).toBe(true)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'tags',
        isNodesError: false,
        isTemplatesError: false,
      })
    ).toBe(false)
  })
})

describe('isSubscriptionImportDirty', () => {
  const emptyImport: SubscriptionImportValues = {
    importName: '',
    importUrl: '',
    importFilename: '',
    importDescription: '',
    hasUploadFile: false,
    overwriteId: '__new__',
    defaultOverwriteId: '__new__',
    rawOutput: false,
    uploadName: '',
    uploadFilename: '',
    uploadDescription: '',
    configName: '',
    configFilename: '',
    configDescription: '',
    configContent: '',
  }

  it('returns false when all import tabs are untouched', () => {
    expect(isSubscriptionImportDirty(emptyImport)).toBe(false)
  })

  it('returns true when remote import, upload, or config tab has unsaved input', () => {
    expect(
      isSubscriptionImportDirty({
        ...emptyImport,
        importUrl: 'https://example.com/sub',
      })
    ).toBe(true)
    expect(
      isSubscriptionImportDirty({ ...emptyImport, hasUploadFile: true })
    ).toBe(true)
    expect(
      isSubscriptionImportDirty({ ...emptyImport, overwriteId: '42' })
    ).toBe(true)
    expect(isSubscriptionImportDirty({ ...emptyImport, rawOutput: true })).toBe(
      true
    )
    expect(
      isSubscriptionImportDirty({
        ...emptyImport,
        configContent: '{"log":{"level":"info"}}',
      })
    ).toBe(true)
  })
})

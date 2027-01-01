import { describe, expect, it } from 'vitest'
import {
  isModifiedLinkClick,
  resolveDialogCloseDecision,
  resolveGuardedLinkNavigationDecision,
} from '@/hooks/use-guarded-dialog-close'
import {
  NEW_UPLOAD_TARGET,
  type SubscriptionFormValues,
  type SubscriptionImportValues,
  canConfirmSubscriptionDelete,
  classifySubscriptionDeliveryMode,
  formatJsonConfigContent,
  hasSubscriptionAdvancedErrors,
  hasSubscriptionAdvancedValues,
  isJsonConfigFile,
  isSubscriptionFormDirty,
  isSubscriptionFormSaveBlockedByLookupError,
  isSubscriptionImportDirty,
  resolveConfigEditorState,
  resolveUploadTargetSelection,
  validateConfigEditorContent,
  validateSubscriptionForm,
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

describe('guarded link navigation decisions', () => {
  it('detects modified and non-primary clicks', () => {
    expect(isModifiedLinkClick({ button: 0 })).toBe(false)
    expect(isModifiedLinkClick({ button: 1 })).toBe(true)
    expect(isModifiedLinkClick({ metaKey: true })).toBe(true)
    expect(isModifiedLinkClick({ ctrlKey: true })).toBe(true)
    expect(isModifiedLinkClick({ shiftKey: true })).toBe(true)
    expect(isModifiedLinkClick({ altKey: true })).toBe(true)
    expect(isModifiedLinkClick({ defaultPrevented: true })).toBe(true)
  })

  it('blocks navigation during active saves, prompts when dirty, and navigates when clean', () => {
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: false, isPending: true },
        { button: 0 }
      )
    ).toBe('block')
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: true, isPending: true },
        { button: 0 }
      )
    ).toBe('block')
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: true, isPending: false },
        { button: 0 }
      )
    ).toBe('confirm')
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: false, isPending: false },
        { button: 0 }
      )
    ).toBe('navigate')
  })

  it('preserves browser modifier clicks when not pending', () => {
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: false, isPending: false },
        { button: 0, metaKey: true }
      )
    ).toBe('ignore')
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: true, isPending: false },
        { button: 0, ctrlKey: true }
      )
    ).toBe('ignore')
    expect(
      resolveGuardedLinkNavigationDecision(
        { isDirty: false, isPending: true },
        { button: 0, metaKey: true }
      )
    ).toBe('block')
  })
})

describe('raw_output bypass and inline form validation', () => {
  const validValues = {
    name: '主力订阅',
    selectionMode: 'tags' as const,
    selectedTags: [] as string[],
    selectedNodeIds: [] as number[],
    expireAtLocal: '',
    trafficLimit: '',
    customShortCode: '',
    rawOutput: true,
  }

  it('skips lookup-error save blocks when raw_output is enabled in edit mode', () => {
    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'tags',
        isNodesError: true,
        isTemplatesError: true,
        isEdit: true,
        rawOutput: true,
      })
    ).toBe(false)

    expect(
      isSubscriptionFormSaveBlockedByLookupError({
        selectionMode: 'tags',
        isNodesError: true,
        isTemplatesError: false,
        isEdit: false,
        rawOutput: true,
      })
    ).toBe(true)
  })

  it('skips dynamic tag and node selection validation when raw_output is enabled in edit mode', () => {
    expect(validateSubscriptionForm(validValues, { isEdit: true })).toEqual({
      errors: {},
      firstInvalidField: null,
    })

    expect(
      validateSubscriptionForm(
        { ...validValues, selectionMode: 'nodes' },
        { isEdit: true }
      )
    ).toEqual({
      errors: {},
      firstInvalidField: null,
    })

    expect(
      validateSubscriptionForm(
        { ...validValues, rawOutput: false },
        { isEdit: true }
      )
    ).toEqual({
      errors: { selection: '请至少选择一个节点标签' },
      firstInvalidField: 'selection',
    })
  })

  it('returns per-field errors and first invalid field in DOM order', () => {
    const result = validateSubscriptionForm(
      {
        name: '   ',
        selectionMode: 'nodes',
        selectedTags: [],
        selectedNodeIds: [],
        expireAtLocal: 'not-a-date',
        trafficLimit: '-5',
        customShortCode: 'bad_code!',
        rawOutput: false,
      },
      { isEdit: false }
    )

    expect(result.firstInvalidField).toBe('name')
    expect(result.errors).toEqual({
      name: '请输入订阅名称',
      selection: '请至少选择一个节点',
      expireAtLocal: '过期时间格式无效',
      trafficLimit: '流量限制必须为大于 0 的数字',
      customShortCode: '自定义短链接码只能包含英文字母和数字',
    })
    expect(hasSubscriptionAdvancedErrors(result.errors)).toBe(true)
  })

  it('detects when advanced fields have configured values or errors', () => {
    expect(
      hasSubscriptionAdvancedValues({
        filename: '',
        description: '',
        expireAtLocal: '',
        trafficLimit: '',
        customShortCode: '',
        rawOutput: false,
      })
    ).toBe(false)

    expect(
      hasSubscriptionAdvancedValues({
        filename: '',
        description: '',
        expireAtLocal: '',
        trafficLimit: '500',
        customShortCode: '',
        rawOutput: false,
      })
    ).toBe(true)

    expect(hasSubscriptionAdvancedErrors({ name: '请输入订阅名称' })).toBe(
      false
    )
    expect(
      hasSubscriptionAdvancedErrors({
        customShortCode: '自定义短链接码只能包含英文字母和数字',
      })
    ).toBe(true)
  })
})

describe('upload target selection transition', () => {
  const existingFiles = [
    { id: 1, raw_output: true },
    { id: 2, raw_output: false },
  ]

  it('inherits raw_output when selecting an existing subscription and resets to false on NEW_UPLOAD_TARGET', () => {
    const rawTarget = resolveUploadTargetSelection('1', existingFiles)
    expect(rawTarget).toEqual({ overwriteId: '1', rawOutput: true })

    const normalTarget = resolveUploadTargetSelection('2', existingFiles)
    expect(normalTarget).toEqual({ overwriteId: '2', rawOutput: false })

    const resetToNew = resolveUploadTargetSelection(
      NEW_UPLOAD_TARGET,
      existingFiles
    )
    expect(resetToNew).toEqual({
      overwriteId: NEW_UPLOAD_TARGET,
      rawOutput: false,
    })

    expect(
      isSubscriptionImportDirty({
        importName: '',
        importUrl: '',
        importFilename: '',
        importDescription: '',
        hasUploadFile: false,
        overwriteId: resetToNew.overwriteId,
        defaultOverwriteId: NEW_UPLOAD_TARGET,
        rawOutput: resetToNew.rawOutput,
        uploadName: '',
        uploadFilename: '',
        uploadDescription: '',
        configName: '',
        configFilename: '',
        configDescription: '',
        configContent: '',
      })
    ).toBe(false)
  })
})

describe('delete confirmation readiness', () => {
  it('disables confirmation while assigned users lookup or delete mutation is pending', () => {
    expect(
      canConfirmSubscriptionDelete({
        hasFile: true,
        isUsersPending: true,
        isDeletePending: false,
      })
    ).toBe(false)

    expect(
      canConfirmSubscriptionDelete({
        hasFile: true,
        isUsersPending: false,
        isDeletePending: true,
      })
    ).toBe(false)

    expect(
      canConfirmSubscriptionDelete({
        hasFile: false,
        isUsersPending: false,
        isDeletePending: false,
      })
    ).toBe(false)
  })

  it('allows confirmation once users lookup settles (success or error)', () => {
    expect(
      canConfirmSubscriptionDelete({
        hasFile: true,
        isUsersPending: false,
        isDeletePending: false,
      })
    ).toBe(true)
  })
})

describe('config editor JSON validation and formatting', () => {
  it('identifies non-raw JSON files while exempting raw-output and YAML files', () => {
    expect(isJsonConfigFile('prod_main.json', false)).toBe(true)
    expect(isJsonConfigFile('prod_main.JSON', false)).toBe(true)
    expect(isJsonConfigFile('prod_main.json', true)).toBe(false)
    expect(isJsonConfigFile('legacy.yaml', false)).toBe(false)
    expect(isJsonConfigFile('legacy.yml', false)).toBe(false)
  })

  it('validates non-raw JSON syntax before saving and exempts raw and YAML files', () => {
    expect(
      validateConfigEditorContent({
        content: '   ',
        filename: 'prod.json',
        isRaw: false,
      })
    ).toBe('配置内容不能为空')

    expect(
      validateConfigEditorContent({
        content: '{"log": {"level": "info"}}',
        filename: 'prod.json',
        isRaw: false,
      })
    ).toBeNull()

    expect(
      validateConfigEditorContent({
        content: '{"log": }',
        filename: 'prod.json',
        isRaw: false,
      })
    ).toMatch(/^JSON 语法错误：/)

    expect(
      validateConfigEditorContent({
        content: 'not valid json at all',
        filename: 'prod.json',
        isRaw: true,
      })
    ).toBeNull()

    expect(
      validateConfigEditorContent({
        content: 'port: 7890\nmode: rule\n',
        filename: 'clash.yaml',
        isRaw: false,
      })
    ).toBeNull()
  })

  it('formats valid JSON and reports syntax errors for invalid JSON', () => {
    expect(formatJsonConfigContent('{"a":1,"b":[true,null]}')).toEqual({
      formatted: '{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}',
      error: null,
    })

    const invalid = formatJsonConfigContent('{bad}')
    expect(invalid.formatted).toBeNull()
    expect(invalid.error).toMatch(/^JSON 语法错误：/)
  })
})

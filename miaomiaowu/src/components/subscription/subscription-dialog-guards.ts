export type ConfigEditorDraft = {
  baseline: string
  content: string
}

export function resolveConfigEditorState(
  serverContent: string,
  draft: ConfigEditorDraft | null,
  dismissedServerContent: string | null
) {
  const baselineContent = draft ? draft.baseline : serverContent
  const content = draft ? draft.content : serverContent
  const isDirty = content !== baselineContent
  const hasServerUpdate = serverContent !== baselineContent
  const showStaleBanner =
    hasServerUpdate && isDirty && dismissedServerContent !== serverContent

  return {
    baselineContent,
    content,
    isDirty,
    hasServerUpdate,
    showStaleBanner,
  }
}

export type SubscriptionDeliveryMode = 'raw' | 'dynamic' | 'static'

export function classifySubscriptionDeliveryMode(file: {
  raw_output?: boolean
  all_nodes?: boolean
  template_filename?: string
  selected_tags?: string[]
  selected_node_ids?: number[]
}): SubscriptionDeliveryMode {
  if (file.raw_output) {
    return 'raw'
  }
  const tpl = (file.template_filename ?? '').toLowerCase()
  if (
    file.all_nodes ||
    tpl.endsWith('.json') ||
    (file.selected_tags && file.selected_tags.length > 0) ||
    (file.selected_node_ids && file.selected_node_ids.length > 0)
  ) {
    return 'dynamic'
  }
  return 'static'
}

export type SubscriptionNodeSelectionMode = 'all' | 'tags' | 'nodes' | 'static'

export type SubscriptionFormValues = {
  name: string
  description: string
  filename: string
  selectionMode: SubscriptionNodeSelectionMode
  selectedTags: string[]
  selectedNodeIds: number[]
  templateFilename: string
  expireAtLocal: string
  trafficLimit: string
  customShortCode: string
  rawOutput: boolean
}

function haveSameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort()
  const sortedB = [...b].sort()
  return sortedA.every((item, idx) => item === sortedB[idx])
}

function haveSameNumberSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort((x, y) => x - y)
  const sortedB = [...b].sort((x, y) => x - y)
  return sortedA.every((item, idx) => item === sortedB[idx])
}

export function isSubscriptionFormDirty(
  current: SubscriptionFormValues,
  initial: SubscriptionFormValues
): boolean {
  return (
    current.name !== initial.name ||
    current.description !== initial.description ||
    current.filename !== initial.filename ||
    current.selectionMode !== initial.selectionMode ||
    current.templateFilename !== initial.templateFilename ||
    current.expireAtLocal !== initial.expireAtLocal ||
    current.trafficLimit !== initial.trafficLimit ||
    current.customShortCode !== initial.customShortCode ||
    current.rawOutput !== initial.rawOutput ||
    !haveSameStringSet(current.selectedTags, initial.selectedTags) ||
    !haveSameNumberSet(current.selectedNodeIds, initial.selectedNodeIds)
  )
}

export function isSubscriptionFormSaveBlockedByLookupError({
  selectionMode,
  isNodesError,
  isTemplatesError,
  isEdit = false,
  rawOutput = false,
}: {
  selectionMode: SubscriptionNodeSelectionMode
  isNodesError: boolean
  isTemplatesError: boolean
  isEdit?: boolean
  rawOutput?: boolean
}): boolean {
  if (isEdit && rawOutput) {
    return false
  }
  const needsNodesLookup = selectionMode === 'tags' || selectionMode === 'nodes'
  if (needsNodesLookup && isNodesError) {
    return true
  }
  return isTemplatesError
}

export type SubscriptionFormField =
  | 'name'
  | 'selection'
  | 'expireAtLocal'
  | 'trafficLimit'
  | 'customShortCode'

export type SubscriptionFormFieldErrors = Partial<
  Record<SubscriptionFormField, string>
>

const SHORT_CODE_REGEX = /^[a-zA-Z0-9]+$/

export function validateSubscriptionForm(
  values: Pick<
    SubscriptionFormValues,
    | 'name'
    | 'selectionMode'
    | 'selectedTags'
    | 'selectedNodeIds'
    | 'expireAtLocal'
    | 'trafficLimit'
    | 'customShortCode'
    | 'rawOutput'
  >,
  options: { isEdit: boolean }
): {
  errors: SubscriptionFormFieldErrors
  firstInvalidField: SubscriptionFormField | null
} {
  const errors: SubscriptionFormFieldErrors = {}
  const bypassDynamicSelection = options.isEdit && values.rawOutput

  if (!values.name.trim()) {
    errors.name = '请输入订阅名称'
  }

  if (!bypassDynamicSelection) {
    if (values.selectionMode === 'tags' && values.selectedTags.length === 0) {
      errors.selection = '请至少选择一个节点标签'
    } else if (
      values.selectionMode === 'nodes' &&
      values.selectedNodeIds.length === 0
    ) {
      errors.selection = '请至少选择一个节点'
    }
  }

  const trimmedExpireAt = values.expireAtLocal.trim()
  if (trimmedExpireAt) {
    const parsedDate = new Date(trimmedExpireAt)
    if (Number.isNaN(parsedDate.getTime())) {
      errors.expireAtLocal = '过期时间格式无效'
    }
  }

  const trimmedTrafficLimit = values.trafficLimit.trim()
  if (trimmedTrafficLimit) {
    const parsedTrafficLimit = Number(trimmedTrafficLimit)
    if (!Number.isFinite(parsedTrafficLimit) || parsedTrafficLimit <= 0) {
      errors.trafficLimit = '流量限制必须为大于 0 的数字'
    }
  }

  const trimmedShortCode = values.customShortCode.trim()
  if (trimmedShortCode && !SHORT_CODE_REGEX.test(trimmedShortCode)) {
    errors.customShortCode = '自定义短链接码只能包含英文字母和数字'
  }

  const fieldOrder: SubscriptionFormField[] = [
    'name',
    'selection',
    'expireAtLocal',
    'trafficLimit',
    'customShortCode',
  ]
  const firstInvalidField =
    fieldOrder.find((field) => Boolean(errors[field])) ?? null

  return { errors, firstInvalidField }
}

export function hasSubscriptionAdvancedValues(
  values: Pick<
    SubscriptionFormValues,
    | 'filename'
    | 'description'
    | 'expireAtLocal'
    | 'trafficLimit'
    | 'customShortCode'
    | 'rawOutput'
  >
): boolean {
  return Boolean(
    values.filename.trim() ||
      values.description.trim() ||
      values.expireAtLocal.trim() ||
      values.trafficLimit.trim() ||
      values.customShortCode.trim() ||
      values.rawOutput
  )
}

export function hasSubscriptionAdvancedErrors(
  errors: SubscriptionFormFieldErrors
): boolean {
  return Boolean(
    errors.expireAtLocal || errors.trafficLimit || errors.customShortCode
  )
}

export const NEW_UPLOAD_TARGET = '__new__'

export function resolveUploadTargetSelection(
  nextOverwriteId: string,
  existingFiles: ReadonlyArray<{ id: number; raw_output?: boolean }>,
  newTargetValue: string = NEW_UPLOAD_TARGET
): { overwriteId: string; rawOutput: boolean } {
  if (nextOverwriteId === newTargetValue) {
    return { overwriteId: newTargetValue, rawOutput: false }
  }
  const target = existingFiles.find((f) => String(f.id) === nextOverwriteId)
  return {
    overwriteId: nextOverwriteId,
    rawOutput: Boolean(target?.raw_output),
  }
}

export function canConfirmSubscriptionDelete({
  hasFile,
  isUsersPending,
  isDeletePending,
}: {
  hasFile: boolean
  isUsersPending: boolean
  isDeletePending: boolean
}): boolean {
  return hasFile && !isUsersPending && !isDeletePending
}

export function isJsonConfigFile(filename: string, isRaw: boolean): boolean {
  if (isRaw) return false
  return filename.trim().toLowerCase().endsWith('.json')
}

export function validateConfigEditorContent({
  content,
  filename,
  isRaw,
}: {
  content: string
  filename: string
  isRaw: boolean
}): string | null {
  if (!content.trim()) {
    return '配置内容不能为空'
  }
  if (isJsonConfigFile(filename, isRaw)) {
    try {
      JSON.parse(content)
    } catch (error) {
      const detail = error instanceof Error ? error.message : '格式无效'
      return `JSON 语法错误：${detail}`
    }
  }
  return null
}

export function formatJsonConfigContent(
  content: string
): { formatted: string; error: null } | { formatted: null; error: string } {
  if (!content.trim()) {
    return { formatted: null, error: '配置内容不能为空' }
  }
  try {
    const parsed: unknown = JSON.parse(content)
    return { formatted: JSON.stringify(parsed, null, 2), error: null }
  } catch (error) {
    const detail = error instanceof Error ? error.message : '格式无效'
    return { formatted: null, error: `JSON 语法错误：${detail}` }
  }
}

export type SubscriptionImportValues = {
  importName: string
  importUrl: string
  importFilename: string
  importDescription: string
  hasUploadFile: boolean
  overwriteId: string
  defaultOverwriteId: string
  rawOutput: boolean
  uploadName: string
  uploadFilename: string
  uploadDescription: string
  configName: string
  configFilename: string
  configDescription: string
  configContent: string
}

export function isSubscriptionImportDirty(
  values: SubscriptionImportValues
): boolean {
  return (
    values.importName.length > 0 ||
    values.importUrl.length > 0 ||
    values.importFilename.length > 0 ||
    values.importDescription.length > 0 ||
    values.hasUploadFile ||
    values.overwriteId !== values.defaultOverwriteId ||
    values.rawOutput ||
    values.uploadName.length > 0 ||
    values.uploadFilename.length > 0 ||
    values.uploadDescription.length > 0 ||
    values.configName.length > 0 ||
    values.configFilename.length > 0 ||
    values.configDescription.length > 0 ||
    values.configContent.length > 0
  )
}

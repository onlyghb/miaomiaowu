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
}: {
  selectionMode: SubscriptionNodeSelectionMode
  isNodesError: boolean
  isTemplatesError: boolean
}): boolean {
  const needsNodesLookup = selectionMode === 'tags' || selectionMode === 'nodes'
  if (needsNodesLookup && isNodesError) {
    return true
  }
  return isTemplatesError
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

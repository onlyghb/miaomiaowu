import { type TempNode } from './types'

export type ResourceKind = 'outbound' | 'endpoint'

export interface InspectorSnapshot {
  jsonText: string
  resourceKind: ResourceKind
}

export interface InspectorDraft extends InspectorSnapshot {
  node: TempNode | null
}

export function applyJsonTextDraft(
  prev: InspectorDraft | null,
  node: TempNode | null,
  initialState: InspectorSnapshot,
  nextJsonText: string
): InspectorDraft {
  const base = prev && prev.node === node ? prev : initialState
  return {
    node,
    jsonText: nextJsonText,
    resourceKind: base.resourceKind,
  }
}

export function applyResourceKindDraft(
  prev: InspectorDraft | null,
  node: TempNode | null,
  initialState: InspectorSnapshot,
  nextResourceKind: ResourceKind
): InspectorDraft {
  const base = prev && prev.node === node ? prev : initialState
  return {
    node,
    jsonText: base.jsonText,
    resourceKind: nextResourceKind,
  }
}

export function isInspectorDirty(
  current: InspectorSnapshot,
  initial: InspectorSnapshot
): boolean {
  return (
    current.jsonText !== initial.jsonText ||
    current.resourceKind !== initial.resourceKind
  )
}

export function parseCommaSeparatedList(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function parseWireGuardReserved(raw: string): number[] {
  return raw
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => Number(item))
    .filter((num) => Number.isInteger(num) && num >= 0 && num <= 255)
    .slice(0, 3)
}

import { useEffect, useRef } from 'react'

/**
 * Return a shallow copy of a search params object with `key` cleared (`undefined`)
 * so TanStack Router removes it from the URL query string.
 */
export function stripSearchParam<
  T extends Record<string, unknown>,
  K extends keyof T,
>(search: T, key: K): T {
  return {
    ...search,
    [key]: undefined,
  }
}

interface UseOneShotUrlActionOptions<TValue> {
  /** Current search parameter value (undefined / null / empty when absent). */
  value: TValue | null | undefined
  /** Whether prerequisites (e.g. loaded data) are satisfied before consuming. */
  ready?: boolean
  /** Optional changing key that retries consumption when a prior attempt returned `false`. */
  retryKey?: unknown
  /**
   * Execute the one-shot UI effect. Return `false` if the value could not be
   * consumed yet (e.g. waiting for a DOM element after clearing filters) so
   * the URL param stays until consumption succeeds.
   */
  onConsume: (value: TValue) => boolean | void
  /** Clear the consumed search parameter (must use `replace: true`). */
  onClear: () => void
}

/**
 * Consume a one-shot URL search parameter (`action`, `inspect`, `focus`),
 * run the target UI effect once, and immediately strip the parameter with
 * `replace: true` so repeat invocations work and background refetches never
 * re-trigger the effect.
 */
export function useOneShotUrlAction<TValue>({
  value,
  ready = true,
  retryKey,
  onConsume,
  onClear,
}: UseOneShotUrlActionOptions<TValue>): void {
  const consumedRef = useRef<TValue | null>(null)
  const onConsumeRef = useRef(onConsume)
  const onClearRef = useRef(onClear)

  useEffect(() => {
    onConsumeRef.current = onConsume
    onClearRef.current = onClear
  })

  useEffect(() => {
    if (value === undefined || value === null || value === '') {
      consumedRef.current = null
      return
    }
    if (!ready) return
    if (consumedRef.current === value) return

    const result = onConsumeRef.current(value)
    if (result === false) return

    consumedRef.current = value
    onClearRef.current()
  }, [value, ready, retryKey])
}

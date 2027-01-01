import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearPendingRedirectNotices,
  enqueueRedirectNotice,
  flushRedirectNotices,
} from './redirect-notice'

describe('redirect-notice queue', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    clearPendingRedirectNotices()
  })

  it('queues notices without invoking toast until flushRedirectNotices runs', () => {
    const infoSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')

    enqueueRedirectNotice({
      id: 'legacy-subscription-redirect',
      message: '该页面已整合至订阅中心',
    })
    expect(infoSpy).not.toHaveBeenCalled()

    flushRedirectNotices()
    expect(infoSpy).toHaveBeenCalledTimes(1)
    expect(infoSpy).toHaveBeenCalledWith('该页面已整合至订阅中心', {
      id: 'legacy-subscription-redirect',
    })

    // Flushing again (e.g. StrictMode double-effect) does not duplicate toasts
    flushRedirectNotices()
    expect(infoSpy).toHaveBeenCalledTimes(1)
  })

  it('deduplicates multiple enqueues with the same id', () => {
    const infoSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')

    enqueueRedirectNotice({
      id: 'legacy-subscription-redirect',
      message: '该页面已整合至订阅中心',
    })
    enqueueRedirectNotice({
      id: 'legacy-subscription-redirect',
      message: '该页面已整合至订阅中心',
    })

    flushRedirectNotices()
    expect(infoSpy).toHaveBeenCalledTimes(1)
  })
})

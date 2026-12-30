import { describe, expect, it } from 'vitest'
import {
  areUsernameSetsEqual,
  getNextRadioIndex,
  getSubscriptionStatus,
  matchesSubscriptionFilter,
} from './subscription-discovery'

describe('getSubscriptionStatus', () => {
  const now = new Date('2026-12-30T12:00:00Z')

  it('classifies permanent and >7d subscriptions as active', () => {
    expect(getSubscriptionStatus(null, now)).toBe('active')
    expect(getSubscriptionStatus(undefined, now)).toBe('active')
    expect(getSubscriptionStatus('', now)).toBe('active')
    expect(getSubscriptionStatus('not-a-date', now)).toBe('active')
    expect(getSubscriptionStatus('2027-01-15T00:00:00Z', now)).toBe('active')
  })

  it('classifies subscriptions expiring within 7 days as expiring', () => {
    expect(getSubscriptionStatus('2026-12-31T12:00:00Z', now)).toBe('expiring')
    expect(getSubscriptionStatus('2027-01-06T12:00:00Z', now)).toBe('expiring')
  })

  it('classifies past subscriptions as expired', () => {
    expect(getSubscriptionStatus('2026-12-30T11:59:59Z', now)).toBe('expired')
    expect(getSubscriptionStatus('2026-10-01T00:00:00Z', now)).toBe('expired')
  })
})

describe('matchesSubscriptionFilter', () => {
  const now = new Date('2026-12-30T12:00:00Z')
  const prodSub = {
    name: '主力全节点聚合订阅',
    description: '香港与新加坡高速专线',
    filename: 'prod_all.yaml',
    template_filename: 'singbox_v114.json',
    custom_short_code: 'vip01',
    expire_at: '2027-06-30T00:00:00Z',
  }
  const expiringSub = {
    name: '测试体验订阅',
    description: '即将到期测试',
    filename: 'trial.yaml',
    expire_at: '2027-01-02T12:00:00Z',
  }
  const expiredSub = {
    name: '已过期订阅',
    description: '旧线路',
    filename: 'old.yaml',
    expire_at: '2026-11-01T00:00:00Z',
  }

  it('filters by status pill', () => {
    expect(matchesSubscriptionFilter(prodSub, '', 'all', now)).toBe(true)
    expect(matchesSubscriptionFilter(prodSub, '', 'active', now)).toBe(true)
    expect(matchesSubscriptionFilter(prodSub, '', 'expiring', now)).toBe(false)
    expect(matchesSubscriptionFilter(expiringSub, '', 'expiring', now)).toBe(
      true
    )
    expect(matchesSubscriptionFilter(expiringSub, '', 'active', now)).toBe(
      false
    )
    expect(matchesSubscriptionFilter(expiredSub, '', 'expired', now)).toBe(true)
  })

  it('filters by keyword across name, description, template, filename, and short code', () => {
    expect(matchesSubscriptionFilter(prodSub, '主力', 'all', now)).toBe(true)
    expect(matchesSubscriptionFilter(prodSub, '新加坡', 'all', now)).toBe(true)
    expect(matchesSubscriptionFilter(prodSub, 'singbox_v114', 'all', now)).toBe(
      true
    )
    expect(matchesSubscriptionFilter(prodSub, 'VIP01', 'all', now)).toBe(true)
    expect(matchesSubscriptionFilter(prodSub, '不存在', 'all', now)).toBe(false)
  })
})

describe('getNextRadioIndex', () => {
  it('navigates forward, backward, and wraps around', () => {
    expect(getNextRadioIndex(0, 'ArrowRight', 5)).toBe(1)
    expect(getNextRadioIndex(4, 'ArrowRight', 5)).toBe(0)
    expect(getNextRadioIndex(0, 'ArrowLeft', 5)).toBe(4)
    expect(getNextRadioIndex(2, 'ArrowLeft', 5)).toBe(1)
    expect(getNextRadioIndex(1, 'ArrowDown', 5)).toBe(2)
    expect(getNextRadioIndex(0, 'ArrowUp', 5)).toBe(4)
  })

  it('jumps to first and last on Home and End', () => {
    expect(getNextRadioIndex(3, 'Home', 5)).toBe(0)
    expect(getNextRadioIndex(1, 'End', 5)).toBe(4)
  })

  it('returns null for unrelated keys or empty groups', () => {
    expect(getNextRadioIndex(0, 'Tab', 5)).toBeNull()
    expect(getNextRadioIndex(0, 'Enter', 5)).toBeNull()
    expect(getNextRadioIndex(0, 'ArrowRight', 0)).toBeNull()
  })
})

describe('areUsernameSetsEqual', () => {
  it('compares username lists ignoring order and duplicates', () => {
    expect(areUsernameSetsEqual(['alice', 'bob'], ['bob', 'alice'])).toBe(true)
    expect(areUsernameSetsEqual(['alice', 'alice'], ['alice'])).toBe(true)
    expect(areUsernameSetsEqual(['alice'], ['alice', 'bob'])).toBe(false)
    expect(areUsernameSetsEqual([], [])).toBe(true)
  })
})

const CLASH_RULE_SPECIAL_TARGETS = [
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PROXY',
  'no-resolve',
] as const

interface ClashRuleObject {
  target?: string
  group?: string
  proxy?: string
  ruleset?: string
  [key: string]: unknown
}

interface ClashConfigLike {
  rules?: unknown[]
  'proxy-groups'?: Array<{ name?: string; [key: string]: unknown }>
  proxies?: Array<{ name?: string; [key: string]: unknown }>
  [key: string]: unknown
}

interface ProxyGroupLike {
  name: string
  proxies: string[]
}

interface ValidateRulesNodesOptions {
  entryFormat?: 'rule' | 'nodeName'
  onMissingNode?: (nodeName: string, rule: unknown, index: number) => void
  onInvalidRule?: (rule: unknown, index: number) => void
}

function buildValidRuleTargets(parsedConfig: ClashConfigLike): Set<string> {
  const validTargets = new Set<string>(CLASH_RULE_SPECIAL_TARGETS)

  parsedConfig['proxy-groups']?.forEach((group) => {
    if (group?.name) {
      validTargets.add(group.name)
    }
  })

  parsedConfig.proxies?.forEach((proxy) => {
    if (proxy?.name) {
      validTargets.add(proxy.name)
    }
  })

  return validTargets
}

/**
 * 验证 rules 中的节点是否存在于 proxy-groups、proxies 或特殊节点中
 */
export function validateRulesNodes(
  parsedConfig: ClashConfigLike,
  options: ValidateRulesNodesOptions = {}
): { missingNodes: string[] } {
  const { entryFormat = 'nodeName', onMissingNode, onInvalidRule } = options
  const rules = parsedConfig.rules || []
  const validTargets = buildValidRuleTargets(parsedConfig)
  const missingNodes = new Set<string>()

  rules.forEach((rule, index) => {
    let nodeName: string | null | undefined = null

    if (typeof rule === 'string') {
      // 字符串格式的规则: "DOMAIN-SUFFIX,google.com,PROXY_GROUP"
      const parts = rule.split(',')
      if (parts.length < 2) return
      nodeName = parts[parts.length - 1].trim()
    } else if (typeof rule === 'object' && rule !== null) {
      // 对象格式的规则，查找可能的节点字段
      const ruleObj = rule as ClashRuleObject
      nodeName =
        ruleObj.target || ruleObj.group || ruleObj.proxy || ruleObj.ruleset
    } else {
      onInvalidRule?.(rule, index)
      return
    }

    // 如果节点名称不在 proxy-groups、proxies 和特殊节点中，添加到缺失列表
    if (nodeName && !validTargets.has(nodeName)) {
      onMissingNode?.(nodeName, rule, index)
      missingNodes.add(entryFormat === 'rule' ? (rule as string) : nodeName)
    }
  })

  return {
    missingNodes: Array.from(missingNodes),
  }
}

/**
 * 将 rules 中缺失的节点目标替换为指定目标
 */
export function replaceMissingRuleNodes(
  parsedConfig: ClashConfigLike,
  replacement: string
): unknown[] {
  const rules = parsedConfig.rules || []
  const validTargets = buildValidRuleTargets(parsedConfig)

  return rules.map((rule) => {
    if (typeof rule === 'string') {
      const parts = rule.split(',')
      if (parts.length < 2) return rule
      const nodeName = parts[parts.length - 1].trim()
      // 如果节点缺失（不在代理组和节点中），替换为用户选择的值
      if (nodeName && !validTargets.has(nodeName)) {
        parts[parts.length - 1] = replacement
        return parts.join(',')
      }
    } else if (typeof rule === 'object' && rule !== null) {
      // 对象格式的规则，检查并替换可能的节点字段
      const ruleObj = rule as ClashRuleObject
      const nodeName =
        ruleObj.target || ruleObj.group || ruleObj.proxy || ruleObj.ruleset
      if (nodeName && !validTargets.has(nodeName)) {
        const updatedRule = { ...ruleObj }
        if (updatedRule.target) updatedRule.target = replacement
        else if (updatedRule.group) updatedRule.group = replacement
        else if (updatedRule.proxy) updatedRule.proxy = replacement
        else if (updatedRule.ruleset) updatedRule.ruleset = replacement
        return updatedRule
      }
    }

    return rule
  })
}

/**
 * 删除指定代理组并移除所有剩余组对其的引用
 */
export function removeProxyGroup<T extends ProxyGroupLike>(
  groups: T[],
  groupName: string
): T[] {
  const filteredGroups = groups.filter((group) => group.name !== groupName)

  return filteredGroups.map((group) => ({
    ...group,
    proxies: group.proxies.filter((proxy) => proxy !== groupName),
  }))
}

/**
 * 重命名代理组并更新其他组对其的引用
 */
export function renameProxyGroup<T extends ProxyGroupLike>(
  groups: T[],
  oldName: string,
  newName: string
): T[] {
  return groups.map((group) => {
    if (group.name === oldName) {
      return { ...group, name: newName }
    }
    return {
      ...group,
      proxies: group.proxies.map((proxy) =>
        proxy === oldName ? newName : proxy
      ),
    }
  })
}

/**
 * 更新 rules 中引用的代理组名称
 */
export function renameRuleTargets(
  rules: unknown[],
  oldName: string,
  newName: string
): unknown[] {
  return rules.map((rule) => {
    if (typeof rule === 'string') {
      // 规则格式: "DOMAIN-SUFFIX,google.com,PROXY_GROUP"
      const parts = rule.split(',')
      if (parts.length >= 3 && parts[2] === oldName) {
        parts[2] = newName
        return parts.join(',')
      }
    } else if (typeof rule === 'object' && rule !== null) {
      // 对象格式的规则，更新 target 字段
      const ruleObj = rule as ClashRuleObject
      if (ruleObj.target && ruleObj.target === oldName) {
        return { ...ruleObj, target: newName }
      }
    }
    return rule
  })
}

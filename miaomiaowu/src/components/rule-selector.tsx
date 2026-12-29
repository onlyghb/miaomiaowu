import { useState, useEffect } from 'react'
import { ChevronDown, ChevronUp, HelpCircle } from 'lucide-react'
import type { PredefinedRuleSetType } from '@/lib/sublink/types'
import { useProxyGroupCategories } from '@/hooks/use-proxy-groups'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

interface RuleSelectorProps {
  ruleSet: PredefinedRuleSetType
  onRuleSetChange: (value: PredefinedRuleSetType) => void
  selectedCategories: string[]
  onCategoriesChange: (categories: string[]) => void
}

export function RuleSelector({
  ruleSet,
  onRuleSetChange,
  selectedCategories,
  onCategoriesChange,
}: RuleSelectorProps) {
  const [isOpen, setIsOpen] = useState(ruleSet === 'custom')
  const {
    data: categories = [],
    isLoading,
    isError,
  } = useProxyGroupCategories()

  // Track the previous ruleset to detect changes
  const [prevRuleSet, setPrevRuleSet] = useState<PredefinedRuleSetType>(ruleSet)
  // Track whether we've initialized
  const [initialized, setInitialized] = useState(false)

  // Initialize selected categories on first load when categories are available
  useEffect(() => {
    if (!initialized && categories.length > 0 && ruleSet !== 'custom') {
      // Calculate preset categories for initial ruleset
      let presetCategories: string[] = []
      if (ruleSet === 'minimal') {
        presetCategories = categories
          .filter((c) => c.presets.includes('minimal'))
          .map((c) => c.name)
      } else if (ruleSet === 'balanced') {
        presetCategories = categories
          .filter((c) => c.presets.includes('balanced'))
          .map((c) => c.name)
      } else if (ruleSet === 'comprehensive') {
        presetCategories = categories.map((c) => c.name)
      }

      if (presetCategories.length > 0) {
        onCategoriesChange(presetCategories)
        setInitialized(true)
      }
    }
  }, [categories, ruleSet, initialized, onCategoriesChange])

  // Update selected categories when ruleset changes (not on initial load)
  useEffect(() => {
    // Only run when ruleSet actually changes after initialization
    if (!initialized) {
      return
    }

    if (ruleSet === prevRuleSet) {
      return
    }

    setPrevRuleSet(ruleSet)

    if (ruleSet !== 'custom') {
      // Calculate preset categories directly to avoid dependency on predefinedRuleSets
      let presetCategories: string[] = []
      if (ruleSet === 'minimal') {
        presetCategories = categories
          .filter((c) => c.presets.includes('minimal'))
          .map((c) => c.name)
      } else if (ruleSet === 'balanced') {
        presetCategories = categories
          .filter((c) => c.presets.includes('balanced'))
          .map((c) => c.name)
      } else if (ruleSet === 'comprehensive') {
        presetCategories = categories.map((c) => c.name)
      }
      onCategoriesChange(presetCategories)
    }
  }, [ruleSet, categories, prevRuleSet, initialized, onCategoriesChange])

  const handleCategoryToggle = (categoryName: string) => {
    if (selectedCategories.includes(categoryName)) {
      onCategoriesChange(selectedCategories.filter((c) => c !== categoryName))
    } else {
      // 添加新类别后，按 categories 中的顺序排序
      const newCategories = [...selectedCategories, categoryName]
      const orderedCategories = categories
        .map((c) => c.name)
        .filter((name) => newCategories.includes(name))
      onCategoriesChange(orderedCategories)
    }
  }

  const handleRuleSetChange = (value: string) => {
    const newRuleSet = value as PredefinedRuleSetType
    onRuleSetChange(newRuleSet)
  }

  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-2'>
        <Label htmlFor='ruleset'>规则选择</Label>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <HelpCircle className='text-muted-foreground h-4 w-4' />
            </TooltipTrigger>
            <TooltipContent className='max-w-xs'>
              <p>
                这个功能是从https://github.com/7Sageer/sublink-worker复制粘贴过来的
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <Select value={ruleSet} onValueChange={handleRuleSetChange}>
        <SelectTrigger id='ruleset'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='custom'>自定义</SelectItem>
          <SelectItem value='minimal'>极简规则</SelectItem>
          <SelectItem value='balanced'>均衡规则（推荐）</SelectItem>
          <SelectItem value='comprehensive'>完整规则</SelectItem>
        </SelectContent>
      </Select>

      <p className='text-muted-foreground text-sm'>
        {ruleSet === 'custom' && '自定义选择需要的规则类别'}
        {ruleSet === 'minimal' && '已自动选择基础规则，可以手动调整'}
        {ruleSet === 'balanced' && '已自动选择常用规则，可以手动调整'}
        {ruleSet === 'comprehensive' && '已自动选择所有规则，可以手动调整'}
      </p>

      <Collapsible open={isOpen} onOpenChange={setIsOpen}>
        <div className='bg-muted/30 rounded-lg border'>
          <CollapsibleTrigger asChild>
            <Button
              type='button'
              variant='ghost'
              className='flex h-auto w-full items-center justify-between px-3.5 py-2.5 text-sm font-medium'
              aria-label={isOpen ? '收起规则类别' : '展开规则类别'}
            >
              <span>
                已选择 {selectedCategories.length} 个类别 ·{' '}
                {isOpen ? '收起自定义类别' : '展开自定义类别'}
              </span>
              {isOpen ? (
                <ChevronUp className='text-muted-foreground h-4 w-4 shrink-0' />
              ) : (
                <ChevronDown className='text-muted-foreground h-4 w-4 shrink-0' />
              )}
            </Button>
          </CollapsibleTrigger>

          <CollapsibleContent className='border-t p-4'>
            {isLoading && (
              <p className='text-muted-foreground text-sm'>
                正在加载规则分类...
              </p>
            )}
            {isError && (
              <p className='text-destructive text-sm'>
                无法加载规则分类，请稍后重试或联系管理员。
              </p>
            )}
            {!isLoading && !isError && categories.length === 0 && (
              <p className='text-muted-foreground text-sm'>
                暂无可用的规则分类
              </p>
            )}
            {!isLoading && !isError && categories.length > 0 && (
              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
                {categories.map((category) => (
                  <label
                    key={category.name}
                    htmlFor={`category-${category.name}`}
                    className='flex cursor-pointer items-center space-x-2 select-none'
                  >
                    <Checkbox
                      id={`category-${category.name}`}
                      checked={selectedCategories.includes(category.name)}
                      onCheckedChange={() =>
                        handleCategoryToggle(category.name)
                      }
                    />
                    <span className='flex items-center gap-1.5 text-sm leading-none'>
                      <span>{category.icon}</span>
                      <span>{category.label}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </CollapsibleContent>
        </div>
      </Collapsible>
    </div>
  )
}

import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// 读取站点配置
const siteConfigPath = path.resolve(__dirname, '../site.json')
const siteConfig = JSON.parse(fs.readFileSync(siteConfigPath, 'utf-8'))

// 如果 url 为空或为 "auto"，使用空字符串（让浏览器使用当前 URL）
const siteUrl =
  siteConfig.url && siteConfig.url !== 'auto' ? siteConfig.url : ''

// 读取 index.html（构建输出在 ../internal/web/dist）
const indexPath = path.resolve(__dirname, '../../internal/web/dist/index.html')
let html = fs.readFileSync(indexPath, 'utf-8')

const faviconIco = siteConfig.favicon || '/images/favicon.ico'
const favicon32 = siteConfig.favicon32 || '/images/favicon-32x32.png'
const favicon16 = siteConfig.favicon16 || '/images/favicon-16x16.png'
const twitterCard = siteConfig.twitterCard || 'summary_large_image'

// 替换配置
html = html
  // 替换 title
  .replace(/<title>.*?<\/title>/g, `<title>${siteConfig.name}</title>`)
  // 替换 meta title
  .replace(
    /<meta\s+name="title"\s+content=".*?"\s*\/>/g,
    `<meta name="title" content="${siteConfig.name}" />`
  )
  // 替换 meta description
  .replace(
    /<meta\s+name="description"\s+content=".*?"\s*\/>/g,
    `<meta name="description" content="${siteConfig.description}" />`
  )
  // 替换 favicon.ico
  .replace(
    /<link\s+rel="icon"\s+type="image\/x-icon"[^>]*\/>/g,
    `<link rel="icon" type="image/x-icon" href="${faviconIco}" sizes="any" data-default-href="${faviconIco}" />`
  )
  // 替换 32x32 PNG favicon
  .replace(
    /<link\s+rel="icon"\s+type="image\/png"\s+sizes="32x32"[^>]*\/>/g,
    `<link rel="icon" type="image/png" sizes="32x32" href="${favicon32}" data-default-href="${favicon32}" />`
  )
  // 替换 16x16 PNG favicon
  .replace(
    /<link\s+rel="icon"\s+type="image\/png"\s+sizes="16x16"[^>]*\/>/g,
    `<link rel="icon" type="image/png" sizes="16x16" href="${favicon16}" data-default-href="${favicon16}" />`
  )
  // 替换 Open Graph URL
  .replace(
    /<meta\s+property="og:url"\s+content=".*?"\s*\/>/g,
    `<meta property="og:url" content="${siteUrl}" />`
  )
  // 替换 Open Graph title
  .replace(
    /<meta\s+property="og:title"\s+content=".*?"\s*\/>/g,
    `<meta property="og:title" content="${siteConfig.name}" />`
  )
  // 替换 Open Graph description
  .replace(
    /<meta\s+property="og:description"\s+content=".*?"\s*\/>/g,
    `<meta property="og:description" content="${siteConfig.description}" />`
  )
  // 替换 Open Graph image
  .replace(
    /<meta\s+property="og:image"\s+content=".*?"\s*\/>/g,
    `<meta property="og:image" content="${siteConfig.previewImage}" />`
  )
  // 替换 Twitter card
  .replace(
    /<meta\s+property="twitter:card"\s+content=".*?"\s*\/>/g,
    `<meta property="twitter:card" content="${twitterCard}" />`
  )
  // 替换 Twitter URL
  .replace(
    /<meta\s+property="twitter:url"\s+content=".*?"\s*\/>/g,
    `<meta property="twitter:url" content="${siteUrl}" />`
  )
  // 替换 Twitter title
  .replace(
    /<meta\s+property="twitter:title"\s+content=".*?"\s*\/>/g,
    `<meta property="twitter:title" content="${siteConfig.name}" />`
  )
  // 替换 Twitter description
  .replace(
    /<meta\s+property="twitter:description"\s+content=".*?"\s*\/>/g,
    `<meta property="twitter:description" content="${siteConfig.description}" />`
  )
  // 替换 Twitter image
  .replace(
    /<meta\s+property="twitter:image"\s+content=".*?"\s*\/>/g,
    `<meta property="twitter:image" content="${siteConfig.twitterImage}" />`
  )
  // 替换 theme-color
  .replace(
    /<meta\s+name="theme-color"\s+content=".*?"\s*\/>/g,
    `<meta name="theme-color" content="${siteConfig.themeColor}" />`
  )
  // 替换 iOS Web App 标题
  .replace(
    /<meta\s+name="apple-mobile-web-app-title"\s+content=".*?"\s*\/>/g,
    `<meta name="apple-mobile-web-app-title" content="${siteConfig.name}" />`
  )
  // 保持 apple-touch-icon 为根相对路径（避免 Vite base:'./' 在嵌套路由下失效）
  .replace(
    /<link\s+rel="apple-touch-icon"[^>]*\/>/g,
    `<link rel="apple-touch-icon" sizes="180x180" href="/images/apple-touch-icon.png" />`
  )

// 写回文件
fs.writeFileSync(indexPath, html, 'utf-8')

console.log('✅ Site configuration injected successfully!')
console.log(`   Name: ${siteConfig.name}`)
console.log(`   URL: ${siteUrl || '(auto - using relative paths)'}`)
console.log(`   Description: ${siteConfig.description}`)

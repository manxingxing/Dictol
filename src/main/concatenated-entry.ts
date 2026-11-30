import postcss from 'postcss'
import selectorParser from 'postcss-selector-parser'
import valueParser from 'postcss-value-parser'
import { parse, serialize } from 'parse5'
import { ENTRY_SCHEME } from './entry-assets'
import { parseNativeDictionaryResourcePath } from './dictionary-entry-url'
import {
  RESOURCE_SOURCE_TAGS,
  addLazyLoadingToImage,
  deferAudioDownload,
  findChildNode,
  findChildNodes,
  getAttr,
  isHtmlElement,
  rewriteEntryHref,
  walkHtmlNode
} from './html-rewritter'

export type ConcatenatedEntry = {
  dictionaryId: number
  dictionaryName: string
  html: string
  customCss?: string
}

export type ConcatenatedEntryTarget = 'electron' | 'web'

const DICTIONARY_SCOPE_PREFIX = 'dictol-dictionary'
const AGGREGATE_BODY_ID = 'dictol-aggregate'
const WEB_CSS_TRANSFORM_VERSION = '2'
const DICTIONARY_COLLAPSE_MARKERS =
  '<span class="dictol-dictionary-collapse-marker"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevrons-up-down dictol-dictionary-collapse-marker-expanded" aria-hidden="true"><path d="m6 9 6 6 6-6"/></path></svg><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-right dictol-dictionary-collapse-marker-collapsed" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg></span>'

export function createConcatenatedEntryDocument(
  entries: readonly ConcatenatedEntry[],
  layout: 'vertical' | 'horizontal' = 'vertical',
  options: { target?: ConcatenatedEntryTarget } = {}
): string {
  const target = options.target ?? 'electron'
  const sections = entries
    .map((entry) => {
      const scopeClass = getDictionaryScopeClass(entry.dictionaryId)
      const { html, htmlClass, bodyClass } = rewriteDictionaryHtml(
        entry.html,
        entry.dictionaryId,
        target
      )
      const customCss = entry.customCss
        ? `<style data-dictionary-custom-css="${entry.dictionaryId}">${escapeStyleContent(rewriteDictionaryCss(entry.customCss, entry.dictionaryId, { inline: true, target }))}</style>`
        : ''
      return `<div id="dictol-dictionary-section-${entry.dictionaryId}" class="dictol-dictionary-section dictol-dictionary-section-${entry.dictionaryId} ${escapeHtml(htmlClass)}" data-dictionary-id="${entry.dictionaryId}"><div class="dictol-dictionary-title" data-dictionary-id="${entry.dictionaryId}" aria-controls="dictol-dictionary-${entry.dictionaryId}" aria-expanded="true"><span class="dictol-dictionary-title-name">${escapeHtml(entry.dictionaryName)}</span>${DICTIONARY_COLLAPSE_MARKERS}</div><div id="dictol-dictionary-${entry.dictionaryId}" class="dictol-dictionary-entry ${scopeClass} ${escapeHtml(bodyClass)}" data-dictionary-id="${entry.dictionaryId}">${customCss}${html}</div></div>`
    })
    .join('')

  return `<body id="${AGGREGATE_BODY_ID}" data-layout="${layout}"><div id="dictol-concatenated-entry" class="dictol-concatenated-entry">${sections}</div></body>`
}

export function rewriteDictionaryCss(
  css: string,
  dictionaryId: number,
  options: { inline?: boolean; target?: ConcatenatedEntryTarget } = {}
): string {
  const target = options.target ?? 'electron'
  try {
    const root = postcss.parse(css)

    root.walkRules((rule) => {
      if (isKeyframesRule(rule)) return
      rule.selector = rewriteSelectors(rule.selector, dictionaryId)
    })
    root.walkAtRules('import', (rule) => {
      rule.params = rewriteCssImportParams(
        rule.params,
        options.inline ? dictionaryId : undefined,
        target
      )
    })
    if (options.inline) {
      root.walkDecls((declaration) => {
        const parsed = valueParser(declaration.value)
        parsed.walk((node) => {
          if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return
          const targetNode = node.nodes.find(
            (child) => child.type !== 'space' && child.type !== 'comment'
          )
          if (targetNode && (targetNode.type === 'string' || targetNode.type === 'word')) {
            targetNode.value = rewriteResourceHref(targetNode.value, dictionaryId, target)
          }
          return false
        })
        declaration.value = parsed.toString()
      })
    }

    if (target === 'web') {
      rewriteViewportHeightUnits(root)
    }

    return root.toString()
  } catch (error) {
    console.warn('Failed to scope dictionary CSS; keeping original CSS', { dictionaryId, error })
    return css
  }
}

function rewriteDictionaryHtml(
  html: string,
  dictionaryId: number,
  target: ConcatenatedEntryTarget
): { html: string; htmlClass: string; bodyClass: string } {
  const document = parse(html)
  walkHtmlNode(document, (node) => {
    if (!isHtmlElement(node)) return

    const tagName = node.tagName.toLowerCase()
    // 重写 inline style标签
    if (tagName === 'style') {
      for (const child of node.childNodes) {
        if ('value' in child && child.nodeName === '#text') {
          child.value = rewriteDictionaryCss(child.value, dictionaryId, { inline: true, target })
        }
      }
    }
    if (target === 'web') {
      const styleAttr = getAttr(node, 'style')
      if (styleAttr) {
        styleAttr.value = rewriteInlineStyleAttribute(styleAttr.value)
      }
    }
    const href = getAttr(node, 'href')
    const src = getAttr(node, 'src')

    if (tagName === 'img') addLazyLoadingToImage(node)
    if (tagName === 'audio') deferAudioDownload(node)
    if ((tagName === 'a' || tagName === 'area') && href) {
      const rewritten = rewriteDictionaryHref(href.value, dictionaryId, target)
      href.value = rewritten.href
      if (rewritten.isAudio && !getAttr(node, 'data-dictol-audio')) {
        node.attrs.push({ name: 'data-dictol-audio', value: '1' })
      }
    } else if (src && RESOURCE_SOURCE_TAGS.has(tagName)) {
      src.value = rewriteResourceHref(
        src.value.replace(/^[\s"]+|[\s"]+$/g, ''),
        dictionaryId,
        target
      )
    } else if (href && tagName === 'link') {
      // 外联 css
      href.value = rewriteResourceHref(
        href.value.replace(/^[\s"]+|[\s"]+$/g, ''),
        dictionaryId,
        target
      )
    }
  })

  // 拆开html，只要 head, body 的内容，而不要html,head,body标签
  // parse5 supplies html/head/body even for fragments. Serialize their contents
  // in document order so scripts retain their order relative to styles and markup.
  const htmlElement = findChildNode(document, ['html'])!
  const documentParts = findChildNodes(htmlElement, ['head', 'body'])
  const body = documentParts.find((node) => node.tagName === 'body')
  return {
    html: documentParts.map((node) => serialize(node)).join(''),
    htmlClass: getAttr(htmlElement, 'class')?.value ?? '',
    bodyClass: body ? (getAttr(body, 'class')?.value ?? '') : ''
  }
}

function rewriteDictionaryHref(
  href: string,
  dictionaryId: number,
  target: ConcatenatedEntryTarget
): { href: string; isAudio: boolean } {
  // entry 词条跳转
  if (/^entry:\/\//i.test(href)) {
    return { href: rewriteEntryHref(href, dictionaryId), isAudio: false }
  }

  // 发音按钮
  if (/^(?:sound|snd|audio):\/\//i.test(href)) {
    try {
      const url = new URL(href)
      const resourcePath = url.hostname ? `/${url.hostname}${url.pathname}` : url.pathname
      if (target === 'web') {
        const normalizedPath = resourcePath.replace(/^\/+/, '')
        return {
          href: `/api/dict/${dictionaryId}/${normalizedPath}${url.search}${url.hash}`,
          isAudio: true
        }
      }
      return {
        href: `${url.protocol}//dictionary-${dictionaryId}.dictol${resourcePath}${url.search}${url.hash}`,
        isAudio: true
      }
    } catch {
      return { href, isAudio: false }
    }
  }
  return { href, isAudio: false }
}

function rewriteResourceHref(
  href: string,
  dictionaryId: number,
  target: ConcatenatedEntryTarget
): string {
  const trimmed = href.trim()
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(?:https?:|data:|blob:|javascript:|mailto:|\/\/)/i.test(trimmed)
  ) {
    return href
  }

  // 重写 file://path 为目标词典资源地址，以便定位资源所属词典
  if (/^file:\/\//i.test(trimmed)) {
    const fullPath = parseNativeDictionaryResourcePath(trimmed, 'file', true)
    if (!fullPath) return href
    if (target === 'web') {
      return formatWebResourceUrl(fullPath, dictionaryId)
    }
    return `${ENTRY_SCHEME}://dictionary-${dictionaryId}.dictol/${fullPath}`
  }

  try {
    const url = new URL(trimmed, `dictol-entry://dictionary-${dictionaryId}.dictol/`)
    if (url.pathname.toLowerCase().endsWith('.css')) {
      url.searchParams.set('dictol-aggregate', '1')
      if (target === 'web') {
        url.searchParams.set('v', WEB_CSS_TRANSFORM_VERSION)
      }
    }
    if (target === 'web') {
      const relativePath = url.pathname.replace(/^\/+/, '')
      return `/api/dict/${dictionaryId}/${relativePath}${url.search}${url.hash}`
    }
    return `${url.protocol}//${url.host}${url.pathname}${url.search}${url.hash}`
  } catch {
    return href
  }
}

function formatWebResourceUrl(fullPath: string, dictionaryId: number): string {
  try {
    const url = new URL(fullPath, 'http://dictol.local/')
    if (url.pathname.toLowerCase().endsWith('.css')) {
      url.searchParams.set('dictol-aggregate', '1')
      url.searchParams.set('v', WEB_CSS_TRANSFORM_VERSION)
    }
    return `/api/dict/${dictionaryId}/${url.pathname.replace(/^\/+/, '')}${url.search}${url.hash}`
  } catch {
    return `/api/dict/${dictionaryId}/${fullPath.replace(/^\/+/, '')}`
  }
}

function rewriteCssImportParams(
  params: string,
  dictionaryId: number | undefined,
  target: ConcatenatedEntryTarget
): string {
  const parsed = valueParser(params)
  const targetNode = parsed.nodes.find((node) => node.type !== 'space' && node.type !== 'comment')
  const urlNode =
    targetNode?.type === 'function' && targetNode.value.toLowerCase() === 'url'
      ? targetNode.nodes.find((node) => node.type !== 'space' && node.type !== 'comment')
      : targetNode
  if (!urlNode || (urlNode.type !== 'string' && urlNode.type !== 'word')) return params
  if (dictionaryId !== undefined) {
    urlNode.value = rewriteResourceHref(urlNode.value, dictionaryId, target)
  }

  // Keep the original path (including relative segments and origin) intact.
  const value = urlNode.value
  const hashIndex = value.indexOf('#')
  const hash = hashIndex < 0 ? '' : value.slice(hashIndex)
  const withoutHash = hashIndex < 0 ? value : value.slice(0, hashIndex)
  const queryIndex = withoutHash.indexOf('?')
  const path = queryIndex < 0 ? withoutHash : withoutHash.slice(0, queryIndex)
  if (!path.toLowerCase().endsWith('.css')) return parsed.toString()

  const query = new URLSearchParams(queryIndex < 0 ? '' : withoutHash.slice(queryIndex + 1))
  query.set('dictol-aggregate', '1')
  if (target === 'web') {
    query.set('v', WEB_CSS_TRANSFORM_VERSION)
  }
  urlNode.value = `${path}?${query}${hash}`
  return parsed.toString()
}

function rewriteSelectors(value: string, dictionaryId: number): string {
  const sectionClass = `dictol-dictionary-section-${dictionaryId}`
  const entryClass = getDictionaryScopeClass(dictionaryId)
  return selectorParser((root) => {
    root.each((selector) => {
      let hasDocumentRoot = false
      selector.walk((node) => {
        const isHtml =
          (node.type === 'tag' && node.value.toLowerCase() === 'html') ||
          (node.type === 'pseudo' && node.value.toLowerCase() === ':root')
        const isBody = node.type === 'tag' && node.value.toLowerCase() === 'body'
        if (!isHtml && !isBody) return
        hasDocumentRoot = true
        node.replaceWith(selectorParser.className({ value: isHtml ? sectionClass : entryClass }))
      })
      if (hasDocumentRoot) {
        // Root references can occur inside :is/:not/:has. Constrain the matched
        // element as well, so alternative branches cannot escape this card.
        const boundary = selectorParser()
          .astSync(`:where(.${sectionClass}, .${sectionClass} *)`)
          .first.first.clone()
        const pseudoElement = selector.nodes.find(
          (node) =>
            node.type === 'pseudo' &&
            (node.value.startsWith('::') ||
              [':before', ':after', ':first-line', ':first-letter'].includes(node.value))
        )
        if (pseudoElement) selector.insertBefore(pseudoElement, boundary)
        else selector.append(boundary)
      } else {
        selector.prepend(selectorParser.combinator({ value: ' ' }))
        selector.prepend(selectorParser.className({ value: getDictionaryScopeClass(dictionaryId) }))
      }
    })
  }).processSync(value)
}

function isKeyframesRule(rule: postcss.Rule): boolean {
  let parent = rule.parent as postcss.Container | undefined
  while (parent) {
    if (parent.type === 'atrule' && /keyframes$/i.test((parent as postcss.AtRule).name)) return true
    parent = parent.parent as postcss.Container | undefined
  }
  return false
}

const VIEWPORT_HEIGHT_UNITS = new Set(['vh', 'svh', 'lvh', 'dvh', 'vb', 'svb', 'lvb', 'dvb'])
const VIEWPORT_MIN_UNITS = new Set(['vmin', 'svmin', 'lvmin', 'dvmin'])
const VIEWPORT_MAX_UNITS = new Set(['vmax', 'svmax', 'lvmax', 'dvmax'])
const HAS_VIEWPORT_HEIGHT_UNIT_RE = /(?:^|[^a-z])(?:[sdl]?v(?:h|b|min|max))\b/i

function rewriteInlineStyleAttribute(styleText: string): string {
  if (!HAS_VIEWPORT_HEIGHT_UNIT_RE.test(styleText)) return styleText
  try {
    const root = postcss.parse(styleText)
    rewriteViewportHeightUnits(root)
    return root.toString()
  } catch {
    return styleText
  }
}

function rewriteViewportHeightUnits(root: postcss.Root): void {
  root.walkDecls((declaration) => {
    const rewritten = rewriteViewportHeightUnitsInValue(declaration.value)
    if (rewritten !== declaration.value) {
      declaration.value = rewritten
    }
  })
}

function rewriteViewportHeightUnitsInValue(value: string): string {
  if (!HAS_VIEWPORT_HEIGHT_UNIT_RE.test(value)) return value
  let changed = false
  const parsed = valueParser(value)
  parsed.walk((node) => {
    if (node.type === 'function' && node.value.toLowerCase() === 'url') {
      return false
    }
    if (node.type !== 'word') return
    const parsedUnit = valueParser.unit(node.value)
    if (!parsedUnit) return
    const unit = parsedUnit.unit.toLowerCase()
    if (VIEWPORT_HEIGHT_UNITS.has(unit)) {
      node.value = `calc(${parsedUnit.number} * var(--dictol-vh, 8px))`
      changed = true
    } else if (VIEWPORT_MIN_UNITS.has(unit)) {
      node.value = `min(calc(${parsedUnit.number} * 1vw), calc(${parsedUnit.number} * var(--dictol-vh, 8px)))`
      changed = true
    } else if (VIEWPORT_MAX_UNITS.has(unit)) {
      node.value = `max(calc(${parsedUnit.number} * 1vw), calc(${parsedUnit.number} * var(--dictol-vh, 8px)))`
      changed = true
    }
    return
  })
  return changed ? parsed.toString() : value
}

function getDictionaryScopeClass(dictionaryId: number): string {
  return `${DICTIONARY_SCOPE_PREFIX}-${dictionaryId}`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }
    return entities[character]!
  })
}

function escapeStyleContent(value: string): string {
  return value.replace(/<\/style/gi, '<\\/style')
}

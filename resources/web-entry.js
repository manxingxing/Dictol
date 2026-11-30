/* eslint-disable @typescript-eslint/explicit-function-return-type */
;(() => {
  const MESSAGE_SOURCE = 'dictol-web-entry'

  const applyViewportHeight = (height) => {
    if (typeof height === 'number' && Number.isFinite(height) && height > 0) {
      document.documentElement.style.setProperty('--dictol-vh', `${height / 100}px`)
    }
  }

  try {
    if (window.parent && window.parent !== window) {
      applyViewportHeight(window.parent.innerHeight)
    }
  } catch {
    // Ignore cross-origin access errors
  }

  const postToParent = (payload) => {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ source: MESSAGE_SOURCE, ...payload }, window.location.origin)
    }
  }

  const initialize = () => {
    let toastTimer = null
    let toastEle = null

    const showShadowToast = (message) => {
      if (!toastEle) {
        const host = document.createElement('div')
        host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;'
        const shadowRoot = host.attachShadow({ mode: 'closed' })
        const style = document.createElement('style')
        style.textContent = `
          .notice {
            position: fixed;
            left: 50%;
            bottom: calc(24px + env(safe-area-inset-bottom, 0px));
            transform: translateX(-50%);
            max-width: calc(100vw - 32px);
            padding: 8px 14px;
            border-radius: 8px;
            background: rgba(32, 32, 32, 0.92);
            color: #ffffff;
            font: 13px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
            opacity: 0;
            transition: opacity 0.15s ease;
          }
          @media (prefers-color-scheme: dark) {
            .notice {
              background: rgba(240, 240, 236, 0.94);
              color: #191919;
            }
          }
        `
        toastEle = document.createElement('div')
        toastEle.className = 'notice'
        shadowRoot.append(style, toastEle)
        document.documentElement.append(host)
      }

      toastEle.textContent = message
      toastEle.style.opacity = '1'
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => {
        toastEle.style.opacity = '0'
      }, 2600)
    }

    window.dictolShowToast = showShadowToast

    // Web 服务不支持调用桌面端配置的 TTS；保留兼容签名避免词典脚本抛出未捕获异常。
    window.playTTS = (_text, _voice, { onStateChange } = {}) => {
      const error = new Error('Web 服务不支持语音朗读。')
      showShadowToast(error.message)
      onStateChange?.('error', error)
    }

    // ── 内置音频播放（支持静态改写的 data-dictol-audio 与词典 JS 动态生成的 sound:// 链接）──
    const soundAudio = new Audio()
    const dictionaryAudioPattern =
      /\.(?:mp3|wav|ogg|oga|opus|webm|weba|flac|aac|mp4|m4a|m4b|m4r|spx)(?:[?#]|$)/i

    const resolveDynamicSoundHref = (anchor, rawHref) => {
      if (!/^(?:sound|snd|audio):\/\//i.test(rawHref)) return ''
      if (!dictionaryAudioPattern.test(rawHref)) return ''
      const section = anchor.closest('.dictol-dictionary-section[data-dictionary-id]')
      const dictionaryId = section?.getAttribute('data-dictionary-id')
      if (!dictionaryId || !/^[1-9]\d*$/.test(dictionaryId)) return ''
      try {
        const url = new URL(rawHref)
        const path = (url.hostname ? `${url.hostname}${url.pathname}` : url.pathname).replace(
          /^\/+/,
          ''
        )
        return path ? `/api/dict/${dictionaryId}/${path}${url.search}${url.hash}` : ''
      } catch {
        return ''
      }
    }

    const resolveAudioUrl = (anchor) => {
      const rawHref = anchor?.getAttribute('href')?.trim()
      if (!rawHref) return ''
      if (anchor.getAttribute('data-dictol-audio') === '1') return rawHref
      return resolveDynamicSoundHref(anchor, rawHref)
    }

    const playDictionaryAudio = (url) => {
      if (!soundAudio.paused) soundAudio.pause()
      soundAudio.src = url
      void soundAudio.play().catch((error) => {
        if (error?.name === 'AbortError') return
        console.error('Failed to play dictionary audio', error)
        showShadowToast('当前浏览器无法播放该词典音频。')
      })
    }

    const installDictionaryAudioFallback = (event) => {
      const target = event.target instanceof Element ? event.target : null
      const anchor = target?.closest('a[href]')
      if (!target || !anchor) return

      const audioUrl = resolveAudioUrl(anchor)
      if (!audioUrl) return

      let fallbackInvoked = false
      const fallback = (clickEvent) => {
        fallbackInvoked = true
        if (clickEvent.defaultPrevented) return
        clickEvent.preventDefault()
        clickEvent.stopPropagation()
        playDictionaryAudio(audioUrl)
      }

      target.addEventListener('click', fallback, { once: true })
      setTimeout(() => {
        if (!fallbackInvoked) target.removeEventListener('click', fallback)
      }, 0)
    }

    document.addEventListener('click', installDictionaryAudioFallback, true)

    // ── entry:// 词条跳转、页内锚点滚动 & 外链安全新标签打开 ──
    const parseEntryTarget = (href) => {
      try {
        const url = new URL(href)
        if (url.protocol !== 'entry:') return null
        const isDictHost = /^dictionary-\d+$/.test(url.hostname)
        const rawPath = isDictHost ? url.pathname.replace(/^\//, '') : url.hostname + url.pathname
        const word = decodeURIComponent(rawPath + url.search).trim()
        const anchor = url.hash ? decodeURIComponent(url.hash.slice(1)) : undefined
        if (!word) return null
        return { word, anchor }
      } catch {
        return null
      }
    }

    const scrollParentToElement = (element, behavior = 'smooth') => {
      if (!(element instanceof HTMLElement)) return
      const top = Math.max(0, Math.round(element.getBoundingClientRect().top + window.scrollY))
      postToParent({ type: 'scroll-to-y', top, behavior })
    }

    document.addEventListener(
      'click',
      (event) => {
        const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
        const href = anchor?.getAttribute('href')?.trim()
        if (!href) return

        if (/^entry:\/\//i.test(href)) {
          event.preventDefault()
          event.stopPropagation()
          const target = parseEntryTarget(href)
          if (target) {
            postToParent({ type: 'lookup', word: target.word, anchor: target.anchor })
          }
          return
        }

        if (href.startsWith('#') && href.length > 1) {
          const targetId = decodeURIComponent(href.slice(1))
          const targetEl =
            document.getElementById(targetId) ??
            document.querySelector(`[name="${CSS.escape(targetId)}"]`)
          if (targetEl instanceof HTMLElement) {
            event.preventDefault()
            scrollParentToElement(targetEl, 'smooth')
          }
          return
        }

        if (/^https?:\/\//i.test(href) && !anchor.getAttribute('target')) {
          anchor.setAttribute('target', '_blank')
          anchor.setAttribute('rel', 'noopener noreferrer')
        }
      },
      true
    )

    // ── 多词典折叠 & 自适应内容高度/卡片位置上报（由外层 window 统一滚动）──
    const container = document.getElementById('dictol-concatenated-entry')
    const sections = Array.from(document.querySelectorAll('.dictol-dictionary-section'))
    const titles = Array.from(document.querySelectorAll('.dictol-dictionary-title'))
    const titlesByEntryId = new Map(
      titles.map((title) => [title.getAttribute('aria-controls'), title])
    )

    let layoutFrame = 0
    let lastLayoutSignature = ''
    let lastEmittedHeight = 0
    let lastGrowthAt = 0
    let consecutiveGrowthCount = 0
    let growthPaused = false
    let lastViewportWidth = window.innerWidth

    const resetRunawayGuard = () => {
      consecutiveGrowthCount = 0
      growthPaused = false
    }

    const emitLayoutNow = () => {
      layoutFrame = 0
      const measuredHeight = container
        ? Math.ceil(container.getBoundingClientRect().height)
        : document.documentElement.scrollHeight
      const height = Math.max(120, measuredHeight)

      // Guard against third-party dictionary JS creating a resize -> innerHeight -> grow feedback loop.
      const now = performance.now()
      if (height > lastEmittedHeight) {
        if (growthPaused) return
        if (lastEmittedHeight > 0 && now - lastGrowthAt < 150) {
          consecutiveGrowthCount += 1
          if (consecutiveGrowthCount >= 6) {
            growthPaused = true
            console.warn(
              '[Dictol Web] Paused iframe height auto-expansion after detecting a resize feedback loop.',
              {
                compatMode: document.compatMode,
                prevHeight: lastEmittedHeight,
                nextHeight: height,
                sections: sections.map((section) => ({
                  id: section.getAttribute('data-dictionary-id'),
                  height: Math.round(section.getBoundingClientRect().height)
                }))
              }
            )
            return
          }
        } else {
          consecutiveGrowthCount = 0
        }
        lastGrowthAt = now
      } else {
        consecutiveGrowthCount = 0
      }

      const sectionOffsets = sections
        .map((section) => {
          const dictionaryId = section.getAttribute('data-dictionary-id')
          if (!dictionaryId) return null
          return {
            dictionaryId: String(dictionaryId),
            top: Math.max(0, Math.round(section.getBoundingClientRect().top + window.scrollY))
          }
        })
        .filter(Boolean)

      const signature = `${height}|${sectionOffsets.map((s) => `${s.dictionaryId}:${s.top}`).join(',')}`
      if (signature === lastLayoutSignature) return
      lastLayoutSignature = signature
      lastEmittedHeight = height
      postToParent({ type: 'layout', height, sections: sectionOffsets })
    }

    const scheduleLayoutReport = () => {
      if (layoutFrame) return
      layoutFrame = requestAnimationFrame(emitLayoutNow)
    }

    const setSectionCollapsed = (entryEl, collapsed) => {
      entryEl.classList.toggle('is-collapsed', collapsed)
      const title = titlesByEntryId.get(entryEl.id)
      title?.classList.toggle('is-collapsed', collapsed)
      title?.setAttribute('aria-expanded', String(!collapsed))
      scheduleLayoutReport()
    }

    document.addEventListener(
      'click',
      (event) => {
        const title =
          event.target instanceof Element ? event.target.closest('.dictol-dictionary-title') : null
        if (!(title instanceof HTMLElement)) return
        event.preventDefault()
        event.stopPropagation()
        const entryId = title.getAttribute('aria-controls')
        const entryEl = entryId ? document.getElementById(entryId) : null
        if (!(entryEl instanceof HTMLElement)) return
        setSectionCollapsed(entryEl, !entryEl.classList.contains('is-collapsed'))
      },
      true
    )

    const expandAndLocateDictionary = (dictionaryId, behavior = 'smooth') => {
      const numericId = Number(dictionaryId)
      if (!Number.isSafeInteger(numericId) || numericId <= 0) return
      const section = document.getElementById(`dictol-dictionary-section-${numericId}`)
      if (!(section instanceof HTMLElement)) return
      const entryEl = document.getElementById(`dictol-dictionary-${numericId}`)
      if (entryEl instanceof HTMLElement && entryEl.classList.contains('is-collapsed')) {
        setSectionCollapsed(entryEl, false)
      }
      requestAnimationFrame(() => {
        emitLayoutNow()
        const top = Math.max(0, Math.round(section.getBoundingClientRect().top + window.scrollY))
        postToParent({
          type: 'scroll-target',
          dictionaryId: String(numericId),
          top,
          behavior
        })
      })
    }

    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return
      const data = event.data
      if (!data || typeof data !== 'object') return
      if (data.type === 'dictol-web:scroll-to-dictionary') {
        resetRunawayGuard()
        expandAndLocateDictionary(
          data.dictionaryId,
          data.behavior === 'instant' ? 'instant' : 'smooth'
        )
      } else if (data.type === 'dictol-web:set-viewport') {
        applyViewportHeight(data.height)
        resetRunawayGuard()
        scheduleLayoutReport()
      }
    })

    document.addEventListener('pointerdown', resetRunawayGuard, true)
    document.addEventListener('keydown', resetRunawayGuard, true)
    document.addEventListener('load', resetRunawayGuard, true)

    if (typeof ResizeObserver !== 'undefined') {
      const resizeObserver = new ResizeObserver(scheduleLayoutReport)
      if (container) resizeObserver.observe(container)
      else if (document.body) resizeObserver.observe(document.body)
    }

    window.addEventListener('resize', () => {
      if (window.innerWidth !== lastViewportWidth) {
        lastViewportWidth = window.innerWidth
        resetRunawayGuard()
        scheduleLayoutReport()
      }
    })
    window.addEventListener('load', () => {
      emitLayoutNow()
      if (window.location.hash && window.location.hash.length > 1) {
        const targetId = decodeURIComponent(window.location.hash.slice(1))
        const targetEl =
          document.getElementById(targetId) ??
          document.querySelector(`[name="${CSS.escape(targetId)}"]`)
        if (targetEl instanceof HTMLElement) {
          scrollParentToElement(targetEl, 'instant')
        }
      }
    })

    // Report immediately and once again after deferred scripts/styles settle
    emitLayoutNow()
    setTimeout(scheduleLayoutReport, 120)
  }

  if (document.readyState === 'complete') initialize()
  else document.addEventListener('DOMContentLoaded', initialize, { once: true })
})()

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const { app, BrowserWindow, screen } = require('electron')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const native = require('@dictol/ocr-native')

const before = 'COBALT PAPER'
const after = 'SCARLET STONE'
const changeAfterMs = 3000
const afterPaint = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))'
const userData = mkdtempSync(path.join(tmpdir(), 'dictol-frozen-screenshot-'))
app.setPath('userData', userData)

const timeout = setTimeout(() => {
  native.cancelScreenshotRegion()
  console.error('冻结截图实机测试超时。')
  finish(1)
}, 60_000)

function finish(code) {
  clearTimeout(timeout)
  try {
    rmSync(userData, { recursive: true, force: true })
  } catch (error) {
    console.warn('测试目录清理失败。', error.code)
  } finally {
    app.exit(code)
  }
}

async function run() {
  const platform = process.platform
  assert.ok(platform === 'darwin' || platform === 'win32', '需要 macOS 或 Windows 桌面。')
  const displayArgument = process.argv.find((argument) => argument.startsWith('--display='))
  const displayIndex = Number(displayArgument?.slice('--display='.length) ?? 0)
  const engineArgument = process.argv.find((argument) => argument.startsWith('--engine='))
  const engine = engineArgument?.slice('--engine='.length) ?? 'gdi'
  const expectCancel = process.argv.includes('--cancel')
  const availableDisplays = screen.getAllDisplays()
  assert.ok(availableDisplays.length, '未找到可用于测试的显示器。')
  const primary = screen.getPrimaryDisplay()
  const displays = [primary, ...availableDisplays.filter((display) => display.id !== primary.id)]
  assert.ok(
    Number.isInteger(displayIndex) && displayIndex >= 0 && displayIndex < displays.length,
    `--display 应为 0 至 ${displays.length - 1}。`
  )
  if (platform === 'win32')
    assert.ok(engine === 'gdi' || engine === 'wgc', '--engine 应为 gdi 或 wgc。')
  const display = displays[displayIndex]
  const { x, y, width, height } = display.workArea
  const fixtureWidth = Math.min(width, 720)
  const fixtureHeight = Math.min(height, 280)
  const fixture = new BrowserWindow({
    title: 'Dictol 冻结截图验证',
    x: x + Math.floor((width - fixtureWidth) / 2),
    y: y + Math.floor((height - fixtureHeight) / 2),
    width: fixtureWidth,
    height: fixtureHeight,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  try {
    const document = `<!doctype html><meta charset="utf-8"><style>
      body{font:16px system-ui;margin:22px;color:#141414;background:#fff}
      #phrase{font:bold 42px system-ui;margin:28px 0 0;white-space:nowrap}
    </style><p>${expectCancel ? '遮罩出现后，按 Esc 取消。' : '遮罩出现后等待 4 秒，再框选下方大字。'}</p>
    <div id="phrase">${before}</div>`
    await fixture.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(document)}`)
    // Wait until the fixture has had a chance to paint before taking the native snapshot.
    await fixture.webContents.executeJavaScript(afterPaint)
    const target = fixture.getContentBounds()
    console.log({
      platform,
      engine: platform === 'win32' ? engine : 'ScreenCaptureKit',
      displays: displays.map(({ bounds, scaleFactor }) => ({ bounds, scaleFactor })),
      displayIndex
    })

    const baseline = process.memoryUsage.rss()
    let peak = baseline
    const sample = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage.rss())
    }, 50)
    let change
    let changed = false
    let changeError
    try {
      change = setTimeout(() => {
        void fixture.webContents
          .executeJavaScript(
            `document.getElementById('phrase').textContent = ${JSON.stringify(after)}; ${afterPaint}`
          )
          .then(
            () => {
              changed = true
            },
            (error) => {
              changeError = error
            }
          )
      }, changeAfterMs)
      const selection =
        platform === 'darwin'
          ? await native.selectMacScreenshotRegion()
          : await native.selectWindowsScreenshotRegion(engine)
      try {
        if (expectCancel) {
          assert.equal(selection, null, '应通过 Esc 取消并返回空结果。')
        } else {
          if (changeError) throw changeError
          assert.ok(changed, '确认过早或窗口换字失败。请在遮罩出现后等 4 秒再框选。')
          assert.ok(selection, '未确认选区。')
          const bounds =
            platform === 'win32' ? screen.screenToDipRect(null, selection.bounds) : selection.bounds
          assert.equal(
            screen.getDisplayMatching(bounds).id,
            display.id,
            '选区坐标应映射回测试窗口所在的显示器。'
          )
          assert.ok(
            bounds.x >= target.x &&
              bounds.y >= target.y &&
              bounds.x + bounds.width <= target.x + target.width &&
              bounds.y + bounds.height <= target.y + target.height,
            '请将选区限制在测试窗口内容内。'
          )
          const result =
            platform === 'darwin'
              ? await selection.image.recognize(null, ['en-US'], 'accurate')
              : await selection.image.recognize(null, 'en-US')
          const text = result.observations.map((line) => line.text).join(' ')
          assert.ok(/COBALT\s*PAPER/i.test(text), 'OCR 应读取冻结前的文字。')
          assert.ok(!/SCARLET\s*STONE/i.test(text), 'OCR 读到了冻结后更新的文字。')
          console.log('同一冻结帧及显示器坐标验证通过。')
        }
      } finally {
        selection?.image.dispose()
      }
    } finally {
      clearTimeout(change)
      clearInterval(sample)
    }
    await sleep(1000)
    console.log('Electron 主进程 RSS 字节数', {
      baseline,
      peak,
      afterCleanup: process.memoryUsage.rss()
    })
  } finally {
    if (!fixture.isDestroyed()) fixture.destroy()
  }
}

app
  .whenReady()
  .then(run)
  .then(
    () => finish(0),
    (error) => {
      console.error(error)
      finish(1)
    }
  )

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const { app, session } = require('electron')
const { translateWithBingWeb } = require('../../../src/main/translation/bing-web.ts')

const globalHost = 'www.bing.com'
const regionalHost = 'cn.bing.com'
const otherHost = 'bing.com.example.invalid'
const input = '人工智能模型在创建内容方面表现出色。 +&='

function translate() {
  return translateWithBingWeb({
    request: { text: input, sourceLanguage: 'auto', targetLanguage: 'en' },
    signal: AbortSignal.timeout(10_000)
  })
}

async function main() {
  await app.whenReady()
  const protocol = session.defaultSession.protocol
  const requests = []
  let pageVisits = 0
  let route = 'initial'
  protocol.handle('https', async (request) => {
    const { hostname, pathname } = new URL(request.url)
    requests.push(`${request.method} ${hostname}${pathname}`)
    if (hostname === globalHost && pathname === '/translator') {
      pageVisits++
      if (pageVisits === 1 || route === 'regional')
        return Response.redirect(`https://${regionalHost}/translator`)
      if (route === 'untrusted') return Response.redirect(`https://${otherHost}/translator`)
    }
    if (hostname !== globalHost && hostname !== regionalHost)
      return new Response(null, { status: 404 })
    if (pathname === '/translator') {
      const lifetime = hostname === globalHost ? 60_000 : 0
      return new Response(
        `IG: "fixture-ig"; data-iid="fixture-iid"; params_AbusePreventionHelper = ["key", "${hostname}", ${lifetime}]`
      )
    }
    if (pathname === '/ttranslatev3') {
      const form = await request.formData()
      if (form.get('text') !== input || form.get('token') !== hostname || form.get('to') !== 'en') {
        return new Response(null, { status: 400 })
      }
      if (route === 'initial' && hostname === regionalHost)
        return Response.json({ statusCode: 205 })
      if (route === 'regional' && hostname === globalHost)
        return Response.redirect(`https://${regionalHost}/ttranslatev3`, 307)
      return Response.json([
        { detectedLanguage: { language: 'zh-Hans' }, translations: [{ text: 'AI excels.' }] }
      ])
    }
    return new Response(null, { status: 404 })
  })

  try {
    const result = { text: 'AI excels.', detectedSourceLanguage: 'zh-Hans' }
    assert.deepEqual(await translate(), result)
    route = 'regional'
    assert.deepEqual(await translate(), result)
    route = 'untrusted'
    await assert.rejects(translate(), /无效的服务地址/)
    assert.deepEqual(requests, [
      `GET ${globalHost}/translator`,
      `GET ${regionalHost}/translator`,
      `POST ${regionalHost}/ttranslatev3`,
      `GET ${globalHost}/translator`,
      `POST ${globalHost}/ttranslatev3`,
      `POST ${globalHost}/ttranslatev3`,
      `GET ${globalHost}/translator`,
      `GET ${regionalHost}/translator`,
      `POST ${regionalHost}/ttranslatev3`,
      `GET ${globalHost}/translator`
    ])
  } finally {
    protocol.unhandle('https')
  }
}

main().then(
  () => app.exit(0),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)

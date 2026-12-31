import assert from 'node:assert/strict'
import { appendFileSync, utimesSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { host } from './helpers.mjs'

test('新旧内核均能截断 Retry-After，保留原始错误和下一次请求的退避上限', async (t) => {
  const { hooks } = await host(t)
  const failure = Object.freeze({ code: 'RATE_LIMIT', providerRetryAfterMs: 90000 })
  for (const legacy of [false, true]) {
    const event = legacy ? 'agent/request-error' : 'agent/request-finish'
    const payload = legacy ? { failure } : { reason: { kind: 'error', failure } }
    payload.retryPolicy = { mode: 'normal', retryableCodes: ['SERVER'] }
    assert.equal(hooks[event](payload, () => 'next'), 'next')
    assert.equal((payload.failure ?? payload.reason.failure).providerRetryAfterMs, 60000)
    assert.equal(failure.providerRetryAfterMs, 90000)
    assert.equal(payload.retryPolicy.maxRetries, 20)
    assert.equal(payload.retryPolicy.maxDelayMs, 60000)
    const normal = legacy ? { failure: { code: 'SERVER' } } : { reason: { kind: 'error', failure: { code: 'SERVER' } } }
    normal.retryPolicy = { mode: 'normal' }
    hooks[event](normal)
    assert.equal(normal.retryPolicy.maxDelayMs, 10000)
  }
})

test('模型覆盖以本次请求为准，旧事件仍可使用会话模型', async (t) => {
  const { hooks, get } = await host(t, { overrides: [{ provider: 'p', model: 'new', maxRetries: 8 }] })
  const session = { id: 's' }
  hooks['session/event'](session, { type: 'request/context', data: { provider: 'p', model: 'old' } })
  const payload = {
    config: { provider: 'p', model: 'new' }, agent: { session },
    reason: { kind: 'error', failure: { code: 'SERVER' } }, retryPolicy: { mode: 'normal' },
  }
  hooks['agent/request-finish'](payload)
  assert.equal(payload.retryPolicy.maxRetries, 8)
  const legacy = { agent: { session }, provider: 'p', code: 'SERVER', retryPolicy: { mode: 'normal' } }
  hooks['agent/request-error'](legacy)
  assert.equal(legacy.retryPolicy.maxRetries, 8)
  assert.equal(get().models.s.model, 'new')
})

test('累计和最近 50 条共享完整事件，跨进程追加半行时等待写完', async (t) => {
  const { get, events } = await host(t)
  const lines = Array.from({ length: 60 }, (_, t) => JSON.stringify({ t: t + 1, kind: 'retry', code: 'SERVER' }))
  writeFileSync(events, lines.join('\n') + '\n')
  assert.equal(get().lifetime.retries, 60)
  const row = Buffer.from('{"t":61,"kind":"retry","provider":"模型"}\n')
  appendFileSync(events, row.subarray(0, -5))
  assert.equal(get().stats.recent.at(-1).t, 60)
  appendFileSync(events, row.subarray(-5))
  const { lifetime, stats } = get()
  assert.equal(lifetime.byProvider['模型'], 1)
  assert.equal(lifetime.retries, 61)
  assert.equal(stats.retries, 0)
  assert.deepEqual(stats.recent.map(e => e.t), Array.from({ length: 50 }, (_, i) => i + 12))
  assert.deepEqual(get().lifetime, lifetime)
})

test('日志轮转后新文件已超过旧偏移时，统计仍从头开始', async (t) => {
  const { hooks, get, events } = await host(t)
  writeFileSync(events, '{"t":1,"kind":"cap"}\n')
  assert.equal(get().lifetime.capped, 1)
  appendFileSync(events, '{"t":2,"kind":"skip"}\n'.repeat(25000))
  const data = { retryId: 'r', retry: 1, provider: 'p', failure: { code: 'TIMEOUT' }, delayMs: 500 }
  const session = { id: 's', log: [{ type: 'llm/retry', data }] }
  hooks['session/event'](session, { type: 'llm/retry-started', time: 3, data: { retryId: 'r', retry: 1 } })
  const { lifetime, stats } = get()
  assert.equal(lifetime.capped, 0)
  assert.equal(lifetime.byCode.TIMEOUT, 1)
  assert.equal(stats.recent.length, 1)
})

test('其他进程用等长内容重写事件文件后，刷新显示新记录', async (t) => {
  const { get, events } = await host(t)
  writeFileSync(events, '{"t":1,"kind":"retry","code":"SERVER"}\n')
  utimesSync(events, 1, 1)
  assert.equal(get().lifetime.byCode.SERVER, 1)
  writeFileSync(events, '{"t":2,"kind":"retry","code":"CUSTOM"}\n')
  const { lifetime, stats } = get()
  assert.deepEqual(lifetime.byCode, { CUSTOM: 1 })
  assert.equal(stats.recent[0].t, 2)
})

test('日志尾部保留跨块中文和没有换行符的末行', async (t) => {
  const { get, log } = await host(t)
  const lines = Array.from({ length: 520 }, (_, i) => i + ' 日志'.repeat(40))
  writeFileSync(log, lines.join('\n'))
  assert.deepEqual(get('log?tail=500').lines, lines.slice(-500))
  appendFileSync(log, '\n')
  assert.deepEqual(get('log').lines, lines.slice(-80))
})

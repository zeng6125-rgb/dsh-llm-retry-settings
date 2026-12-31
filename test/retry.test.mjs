import assert from 'node:assert/strict'
import test from 'node:test'
import { host } from './helpers.mjs'

const plan = { turn: 1, step: 1, provider: 'p', mode: 'normal', retryId: 'r', retry: 1, delayMs: 500, failure: { code: 'SERVER' } }

function request(hooks, session, hint, provider = 'p', mode = 'normal') {
  const payload = {
    turn: 1, step: 1, agent: { session }, config: { provider, model: 'm' },
    reason: { kind: 'error', failure: { code: 'SERVER', providerRetryAfterMs: hint } },
    retryPolicy: { mode, retryableCodes: ['SERVER'] },
  }
  hooks['agent/request-finish'](payload)
  return payload.retryPolicy
}

function emit(hooks, session, type, data) {
  const event = { type, time: Date.now(), data }
  session.log.push(event)
  hooks['session/event'](session, event)
}

test('同一步的长短 Retry-After 和普通失败共享次数，不影响其他 provider 或下一步', async (t) => {
  const { hooks } = await host(t, { maxRetries: 2 })
  const session = { id: 'a', log: [] }
  for (const [i, delayMs] of [30000, 43000].entries()) {
    const policy = request(hooks, session, delayMs)
    assert.equal(policy.maxRetries, 2)
    assert.ok(policy.maxDelayMs >= delayMs)
    const data = { ...plan, retry: i + 1, delayMs }
    emit(hooks, session, 'llm/retry', data)
    emit(hooks, session, 'llm/retry-started', { turn: 1, step: 1, retryId: data.retryId, retry: data.retry })
  }
  assert.equal(request(hooks, session).maxRetries, 0)
  assert.equal(request(hooks, session, 11000).maxRetries, 0)
  assert.equal(request(hooks, session, 30000, 'other').maxRetries, 2)
  assert.equal(request(hooks, session, 30000, 'p', 'always').maxRetries, undefined)
  emit(hooks, session, 'step/start', { turn: 1, step: 2 })
  assert.equal(request(hooks, session).maxRetries, 2)
})

test('热重载恢复同一步已用额度，历史记录不重复计入本进程', async (t) => {
  const { hooks, get } = await host(t, { maxRetries: 1 })
  const session = { id: 'a', log: [{ type: 'step/start' }, { type: 'llm/retry', data: plan }] }
  assert.equal(request(hooks, session, 30000).maxRetries, 0)
  assert.equal(get().stats.retries, 0)
})

test('只统计已经开始的重试，使用内核记录的实际退避时间', async (t) => {
  const { hooks, get } = await host(t)
  const session = { id: 'a', log: [] }
  for (const retry of [1, 2]) {
    request(hooks, session)
    const started = { turn: 1, step: 1, retryId: 'r', retry }
    emit(hooks, session, 'llm/retry', { ...plan, retry, delayMs: 500 * retry })
    assert.equal(get().stats.retries, retry - 1)
    emit(hooks, session, 'llm/retry-started', started)
  }
  request(hooks, session)
  emit(hooks, session, 'llm/retry', { ...plan, retry: 3, delayMs: 2000 })
  emit(hooks, session, 'turn/end', { turn: 1, reason: { kind: 'aborted' } })
  const { stats, lifetime } = get()
  assert.equal(stats.retries, 2)
  assert.deepEqual(stats.recent.map(e => e.delayMs), [500, 1000])
  assert.deepEqual(stats.byCode, { SERVER: 2 })
  assert.deepEqual(lifetime.byProvider, { p: 2 })
  assert.equal(stats.recent[0].model, 'm')
})

test('设置次数为 0 或错误未被内核重试时，不生成重试记录', async (t) => {
  const { hooks, get } = await host(t, { maxRetries: 0 })
  request(hooks, { id: 'a', log: [] })
  hooks['agent/request-error']({ code: 'INVALID_REQUEST' })
  assert.equal(get().stats.retries, 0)
  assert.equal(get().lifetime.events, 0)
})

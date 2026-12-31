import assert from 'node:assert/strict'
import test from 'node:test'
import { host } from './helpers.mjs'

const truncated = { kind: 'max-tokens' }
const timeout = { kind: 'error', error: { code: 'TIMEOUT' } }

async function setup(t) {
  const session = { id: 's', log: [] }
  const sent = []
  const agent = { session, inbox: {}, whenIdle: () => Promise.resolve(), followup: msg => sent.push(msg) }
  const settings = { autoContinue: true, maxContinuations: 1, continueOnError: true }
  const { hooks, config, get } = await host(t, settings, new Map([[session.id, agent]]))
  function end(turn, reason = truncated) {
    const event = { type: 'turn/end', data: { turn, reason } }
    session.log.push(event)
    hooks['session/event'](session, event)
    hooks['agent/status']({ status: 'idle', agent })
  }
  function update(values) {
    Object.assign(config, values)
    hooks['loader/volatile-update']()
  }
  return { agent, hooks, sent, end, update, get }
}

for (const [name, reason, change] of [
  ['关闭自动续写', truncated, { autoContinue: false }],
  ['调低续写上限', truncated, { maxContinuations: 0 }],
  ['关闭错误续写', timeout, { continueOnError: false }],
]) {
  test('等待空闲期间' + name + '，取消待发消息且不占用续写次数', async (t) => {
    const { end, update, sent, get } = await setup(t)
    end(1, reason)
    update(change)
    await Promise.resolve()
    assert.equal(sent.length, 0)
    update({ autoContinue: true, maxContinuations: 1, continueOnError: true })
    end(2, reason)
    await Promise.resolve()
    end(3, reason)
    await Promise.resolve()
    assert.equal(sent.length, 1)
    assert.equal(get().stats.capped, 1)
  })
}

test('首次续写等待期间，人工发言、新回合结束或会话释放会取消投递', async (t) => {
  const { end, hooks, agent, sent } = await setup(t)
  end(1)
  hooks['session/event'](agent.session, { type: 'user/message', data: { source: { kind: 'user' } } })
  hooks['agent/status']({ status: 'idle', agent })
  await Promise.resolve()
  end(2)
  end(3, { kind: 'completed' })
  await Promise.resolve()
  end(4)
  hooks['session/disposed'](agent.session)
  await Promise.resolve()
  assert.equal(sent.length, 0)
})

test('让位给排队消息和投递失败都不扣续写次数', async (t) => {
  const { end, agent, sent, get } = await setup(t)
  end(1)
  agent.inbox.nextTurn = [{}]
  await Promise.resolve()
  agent.inbox.nextTurn = []
  const send = agent.followup
  agent.followup = () => { throw new Error('failed') }
  end(2)
  await Promise.resolve()
  agent.followup = send
  end(3)
  await Promise.resolve()
  assert.equal(get().stats.skipped, 1)
  assert.equal(sent.length, 1)
})

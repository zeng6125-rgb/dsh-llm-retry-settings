import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function host(t, options = {}, agents) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-retry-test-'))
  const previous = process.env.DSH_HOME
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    assert.equal(dirname(home), tmpdir())
    rmSync(home, { recursive: true, force: true })
  })
  process.env.DSH_HOME = home
  const { apply, name } = await import('../lib/index.js?' + encodeURIComponent(home))
  const hooks = {}
  const routes = {}
  const config = { enabled: true, maxRetries: 20, ...options }
  apply({
    agents,
    logger: { info() {}, warn: assert.fail },
    on(key, handler) { hooks[key] = handler },
    effect(fn) {
      const dispose = fn()
      if (dispose) t.after(dispose)
    },
    inject([key], fn) {
      if (key === 'settings') fn({ settings: { configure() {} }, effect: this.effect })
      if (key === 'webServer') fn({ webServer: { register(route) { routes[route.path] = route.handler } } })
    },
  }, config)
  function get(path = 'stats') {
    const url = '/' + name + '/' + path
    let body
    routes[url.split('?')[0]]({ method: 'GET', url }, { writeHead() {}, end(text) { body = JSON.parse(text) } })
    return body
  }
  const dir = join(home, 'logs', name)
  return { hooks, get, config, events: join(dir, 'events.jsonl'), log: join(dir, 'host.log') }
}

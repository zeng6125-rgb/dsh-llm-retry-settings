import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformSync } from 'esbuild'

// 读取折线坐标和无障碍说明，无需启动宿主或浏览器。
const src = readFileSync(new URL('../src/client/index.jsx', import.meta.url), 'utf8')
const { code } = transformSync(src + '\nexport { BackoffViz, setLangOf }', {
  loader: 'jsx', format: 'cjs', jsxFactory: 'element',
})
const client = {}
let points, description
runInNewContext(code, {
  module: client,
  require: () => ({ memo: fn => fn }),
  element: (tag, props, ...children) => {
    if (tag === 'polyline') points = props.points.split(' ').map(pair => pair.split(',').map(Number))
    if (props?.role === 'img') description = props['aria-label']
    return children.flat().join(' ')
  },
})
function render(maxRetries, options = {}, lang = 'zh') {
  points = []
  description = ''
  client.exports.setLangOf(lang)
  return client.exports.BackoffViz({ maxRetries, initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0, ...options })
}

test('图表只预览前 12 次，预算按全部重试次数计算', () => {
  const zh = render(20)
  assert.equal(points.length, 13) // 原点和 12 次重试
  assert.ok(points.slice(1).every(([x], i) => x > points[i][0]))
  assert.deepEqual(points.map(([, y]) => y), [100, 95, 90, 80, 60, 20, ...Array(7).fill(0)])
  assert.match(zh, /20 次重试累计等待 165\.5s/)
  assert.equal(zh.match(/165\.5s/g).length, 1)
  assert.match(zh, /前 12 次/)
  assert.equal(description.split(' → ').length, 12)
  assert.match(description, /500ms → 1s → 2s → 4s → 8s → 10s/)
  assert.match(render(13, { initialDelayMs: 1 }), /13 次重试累计等待 8\.2s/)
  const en = render(20, {}, 'en')
  assert.match(en, /20 retries · 165\.5s total/)
  assert.match(en, /first 12/i)
})

test('每档加抖动后仍受最大退避限制', () => {
  assert.match(render(2, { initialDelayMs: 600, maxDelayMs: 750, jitterRatio: 0.5 }), /675ms – 1\.5s/)
  assert.match(render(20, { jitterRatio: 0.2 }), /132\.4s – 168\.6s/)
})

test('零次、少量重试与长时间封顶', () => {
  assert.match(render(0), /不会产生任何等待/)
  assert.equal(points.length, 0)
  assert.equal(description, '')
  render(1)
  assert.deepEqual(points, [[0, 100], [100, 95]])
  assert.match(render(5), /5 次重试累计等待 15\.5s/)
  assert.equal(points.length, 6)
  assert.match(render(1000000, { initialDelayMs: 1000, maxDelayMs: 1000 }), /1000000s/)
})

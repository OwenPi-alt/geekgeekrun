import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { waitForJobPage } from './job-page-ready.mjs'

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')

const url = 'https://www.zhipin.com/web/geek/jobs'
function fixture(steps) {
  let tick = 0
  const p = new EventEmitter()
  p.mainFrame = () => p
  p.url = () => new URL(steps[tick].path || url, url).href
  p.isClosed = () => false
  p.evaluate = async () => !!steps[tick].ready
  p.goto = async () => {
    p.emit('request', { isNavigationRequest: () => true, frame: () => p, url: p.url })
    p.emit('framenavigated', p)
    const req = { isNavigationRequest: () => false, frame: () => p, serviceWorker: () => null, url: () => new URL('/wapi/zpuser/wap/getUserInfo.json',url).href }
    p.emit('request', req)
    if (steps[tick].user) p.emit('response', {
      request: () => req,
      url: () => new URL('/wapi/zpuser/wap/getUserInfo.json',url).href,
      json: async () => steps[tick].user
    })
  }
  const go = p.goto
  p.goto = async () => { await go(); await Promise.resolve() }
  p.waitForTimeout = async () => {
    if (tick < steps.length - 1) { tick++; await p.goto() }
  }
  return p
}
const verify = { path: '/web/passport/zp/verify.html' }
const ready = { ready: true, user: {code: 0, id: 2} }
test('manual verification requires a fresh user response on return', async () => {
  const p = fixture([{user:{code:0,id:1}}, verify, ready])
  assert.deepEqual(await waitForJobPage(p,url,'.expect-item'),ready.user)
  assert.equal(p.listenerCount('response') + p.listenerCount('framenavigated'),0)
})
test('stale login and foreign jobs pages cannot pass', async () => {
  for (const last of [{ready:true},{...ready,path:'https://example.org/web/geek/jobs'},verify]) {
    const p = fixture([{user:{code:0}}, verify, last])
    await assert.rejects(waitForJobPage(p,url,'.expect-item',5,10),/JOB_PAGE/)
    assert.equal(p.listenerCount('response'),0)
  }
})
test('normal, denied and invalid sessions',async()=>{
  assert.deepEqual(await waitForJobPage(fixture([ready]),url,''),ready.user)
  assert.equal((await waitForJobPage(fixture([{user:{code:7}}]),url,'')).code,7)
  await assert.rejects(waitForJobPage(fixture([{path:'/web/common/403.html'}]),url,''),/ACCESS_IS_DENIED/)
})

test('a reload or a closed tab cannot reuse the old response',async()=>{
  const reload = fixture([{user:{code:0}}, {ready:true}])
  await assert.rejects(waitForJobPage(reload,url,'',10),/JOB_PAGE_LOAD_TIMEOUT/)
  const closed = fixture([ready])
  closed.isClosed = () => true
  closed.goto = async () => { throw Error('Target closed') }
  await assert.rejects(waitForJobPage(closed,url,''),/JOB_PAGE_CLOSED/)
  const other = fixture([{ready:true,user:{code:42}}])
  await assert.rejects(waitForJobPage(other,url,''),/JOB_PAGE_USER_INFO_ERROR/)
})

test('tabs alone cannot pass before security redirect and a fresh login', async () => {
  const p = fixture([{ready:true,user:{code:0,id:1}}, {path:'/web/passport/zp/security.html'}, ready])
  let count = 0
  p.evaluate = async (read, css) => {
    const old = globalThis.document
    const populated = ++count > 1
    const main = { __vue__: { jobList: populated ? [{}] : [] } }
    globalThis.document = {
      readyState: 'complete',
      querySelector: key => key === '.page-jobs-main' ? main :
        key === css || (populated && key.includes('job-card-box')) ? {getClientRects:()=>[{}]} : null
    }
    try { return read(css) } finally { globalThis.document = old }
  }
  assert.deepEqual(await waitForJobPage(p,url,'.expect-item',100,200), ready.user)
})
test('secondary security timeout is a verification timeout',async()=>{
  await assert.rejects(waitForJobPage(fixture([{path:'/web/passport/zp/security.html'}]),url,'',20,10), /JOB_PAGE_VERIFY_TIMEOUT/)
})

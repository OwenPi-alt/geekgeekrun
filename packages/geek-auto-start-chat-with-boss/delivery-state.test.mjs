import assert from 'node:assert/strict'
import { expectationOrder, isDailyLimit, matchReceipt, sendOnce, checkMarkResponse } from './delivery-state.mjs'

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
const base='https://www.zhipin.com'
const response=(id,code)=>({url:()=>base+'/wapi/zpgeek/friend/add.json?jobId='+id,ok:()=>true,status:()=>200,json:async()=>({code})})
test('exact job ID, not prefix or different origin',()=>{
  assert.equal(matchReceipt(response('123'),base,'12'),false)
  assert.equal(matchReceipt(response('12'),base,'12'),true)
  const post = body => ({url:()=>base+'/wapi/zpgeek/friend/add.json',request:()=>({postData:()=>body})})
  assert.ok(matchReceipt(post('{"jobId":"12"}'),base,'12'))
  assert.ok(matchReceipt(post('jobId=12'),base,'12'))
  assert.ok(!matchReceipt(post('jobId=12&jobId=23'),base,'12'))
  assert.equal(matchReceipt(response('12'), 'https://example.com','12'),false)
})
test('zero remaining and explicit quota stop, positive remaining continues',()=>{
  assert.ok(isDailyLimit('今日沟通人数已达上限，请明天再试'))
  assert.ok(isDailyLimit('剩余 0 次沟通机会'))
  assert.ok(!isDailyLimit('还剩10次沟通机会'))
})
test('timeout, invalid receipt, quota and positive receipts',async()=>{
  let clicks=0
  const btn={evaluate:async()=>true,click:async()=>{clicks++}}
  const page={evaluate:async()=>'',waitForResponse:async()=>{throw Error('timeout')}}
  await assert.rejects(sendOnce(page,base,'1',btn),/UNCONFIRMED/)
  page.evaluate=async()=>'今日沟通次数已用完'
  await assert.rejects(sendOnce(page,base,'1',btn),/USED_OUT/)
  assert.equal(clicks,1)
  page.evaluate=async()=>''
  page.waitForResponse=async()=>response('1',0)
  assert.equal((await sendOnce(page,base,'1',btn)).code,0)
  await assert.rejects(checkMarkResponse(response('1',1)),/UNCONFIRMED/)
  await checkMarkResponse(response('1',0))
})

test('matching tabs first, preserving original DOM positions and all tabs',async()=>{
  const p={$$eval:async()=>['Python(上海)','Java（上海）','架构师(上海)','无标签']}
  assert.deepEqual(await expectationOrder(p,'.expect-item','^(Java|架构师)$'),[1,2,0,3])
  assert.deepEqual(await expectationOrder(p,'.expect-item',''),[0,1,2,3])
  assert.deepEqual(await expectationOrder(p,'.expect-item','^ERP$'),[0,1,2,3])
})
test('quota on a non-2xx receipt is still terminal',async()=>{
  const page={evaluate:async()=>'',waitForResponse:async()=>({status:()=>429,ok:()=>false,json:async()=>({message:'今日沟通人数已达上限'})})}
  await assert.rejects(sendOnce(page,base,'1',{evaluate:async()=>true,click:async()=>{}}),/USED_OUT/)
})

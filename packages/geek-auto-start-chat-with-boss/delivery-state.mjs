import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

// Keep diagnostics independent of the parent terminal and never persist URLs,
// browser credentials, response text, job IDs or exception stacks.
export function deliveryEvent(event) {
  if (!/^(?:[A-Z_]{2,70}|CHAT_(?:HTTP|CODE|BIZ)_-?\d{1,7})$/.test(event)) return
  try {
    const dir = join(process.env.GEEKGEEKRUN_HOME || join(homedir(), '.geekgeekrun'), 'log')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const ts = new Date().toISOString()
    appendFileSync(join(dir, 'delivery-' + ts.slice(0,10) + '.log'),
      ts + ' ' + process.pid + ' ' + event + '\n', {mode:0o600})
  } catch { /* local logging failure must never replay a delivery */ }
}

export function isDailyLimit(text) {
  return /(?:今天|今日|当日|每日).{0,16}(?:沟通|开聊|招呼).{0,15}(?:已达上限|达到上限|已用完|已耗尽|已用尽)|(?:沟通|开聊|招呼).{0,12}(?:已达上限|已用完).{0,12}明天|剩余?\s*0\s*次沟通机会/.test(String(text || '').replace(/\s+/g,''))
}

export async function visibleDailyLimit(page) {
  const text = await page.evaluate(() => Array.from(document.querySelectorAll(
    '.chat-block-dialog, .dialog-wrap .dialog-con, .toast, .boss-toast, .z-tip, .zp-dialog-wrap, [role="alert"]'
  )).filter(el => el.getClientRects().length).map(el => el.innerText).join('\n')).catch(() => '')
  return isDailyLimit(text)
}

export function matchReceipt(response, base, id) {
  let url
  try { url = new URL(response.url()) } catch { return false }
  if (!id || url.origin !== new URL(base).origin || url.pathname !== '/wapi/zpgeek/friend/add.json') return false
  const ids = url.searchParams.getAll('jobId')
  const body = response.request?.().postData() || ''
  if (body.trim().startsWith('{')) {
    try {
      const value = JSON.parse(body).jobId
      if (value != null) ids.push(value)
    } catch { return false }
  } else ids.push(...new URLSearchParams(body).getAll('jobId'))
  return ids.length > 0 && ids.every(value => value === id)
}

export async function sendOnce(page, base, id, button) {
  const quota = 'STARTUP_CHAT_ERROR_DUE_TO_TODAY_CHANCE_HAS_USED_OUT'
  if (await visibleDailyLimit(page)) throw Error(quota)
  const eligible = await button.evaluate((el, expected) => {
    const current = document.querySelector('.page-jobs-main')?.__vue__?.currentJob
    const detail = document.querySelector('.job-detail-box')?.__vue__?.data?.jobInfo
    const action = el.matches('.op-btn-chat') ? el.innerText.trim() === '立即沟通' :
      !!el.closest('.chat-block-dialog .chat-block-footer') && /继续|确认|确定/.test(el.innerText)
    return current?.encryptJobId === expected && detail?.encryptId === expected &&
      action && !!el.getClientRects().length && !el.matches(':disabled,[aria-disabled=true]')
  }, id).catch(() => false)
  if (!eligible) { deliveryEvent('CHAT_BUTTON_CHANGED'); throw Error('JOB_PAGE_CHAT_UNCONFIRMED') }
  const pending = page.waitForResponse(r => matchReceipt(r, base, id), {timeout:60000})
    .then(async r => {
      deliveryEvent('CHAT_HTTP_' + r.status())
      const data = await r.json().catch(() => null)
      if (Number.isInteger(data?.code)) deliveryEvent('CHAT_CODE_' + data.code)
      if (Number.isInteger(data?.zpData?.bizCode)) deliveryEvent('CHAT_BIZ_' + data.zpData.bizCode)
      if (isDailyLimit(data?.message) || isDailyLimit(data?.zpData?.bizData?.chatRemindDialog?.content)) {
        deliveryEvent('CHAT_LIMIT_RESPONSE')
        return {limited:true}
      }
      return r.ok() ? data : null
    }).catch(() => { deliveryEvent('CHAT_NO_RECEIPT'); return null })
  deliveryEvent('CHAT_CLICK')
  try {
    await button.click()
    deliveryEvent('CHAT_BUTTON_CLICKED')
    const body = await pending
    if (body?.limited) throw Error(quota)
    if (body?.code === 0) {
      deliveryEvent('CHAT_CONFIRMED')
      return body
    }
    const dialog = body?.zpData?.bizData?.chatRemindDialog
    if (isDailyLimit(dialog?.content) || isDailyLimit(body?.message) || await visibleDailyLimit(page)) throw Error(quota)
    if (body?.zpData?.bizCode === 1 && dialog?.content) return body
    throw Error('UNCONFIRMED')
  } catch (error) {
    if (error.message === quota) throw error
    throw Error('JOB_PAGE_CHAT_UNCONFIRMED')
  }
}

export async function checkMarkResponse(response) {
  const body = await response.json().catch(() => null)
  if (!response.ok() || body?.code !== 0) {
    deliveryEvent('MARK_UNCONFIRMED')
    throw Error('MARK_UNCONFIRMED')
  }
  deliveryEvent('MARK_CONFIRMED')
}

export function recordRunError(err) {
  const message = String(err?.message || '')
  if (err?.name === 'TimeoutError') {
    const api = message.match(/(?:page|locator|elementHandle)\.(waitForResponse|waitForSelector|waitForFunction|waitForRequest|click|goto|evaluate)/)?.[1]
    deliveryEvent('TIMEOUT_' + (api || 'other').toUpperCase())
  } else if (/^(JOB_|LOGIN_STATUS_|LLM_|STARTUP_CHAT_ERROR_|ACCESS_IS_DENIED)/.test(message)) {
    deliveryEvent(message)
  } else deliveryEvent('WORKER_ERROR')
}

// Keep DOM indices intact. Reorder only within this existing expectation group.
export async function expectationOrder(page, selector, typePattern) {
  const labels = await page.$$eval(selector, els => els.map(el => el.innerText.trim()))
  const indices = labels.map((_, i) => i)
  if (!typePattern || indices.length < 2) return indices
  let rule
  try { rule = new RegExp(typePattern, 'im') } catch { return indices }
  const matches = labels.map(label => rule.test(label.replace(/[（(][^()（）]*[）)]\s*$/, '').trim()))
  const order = indices.sort((a,b) => Number(matches[b]) - Number(matches[a]))
  deliveryEvent(matches[order[0]] ? 'EXPECT_TYPE_FIRST' : 'EXPECT_ORIGINAL_ORDER')
  return order
}

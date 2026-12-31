import { deliveryEvent } from './delivery-state.mjs'
// Keep the same tab open for manual verification. Never reuse a pre-challenge
// identity or change the configured job source. Only activate the official start button.
export async function waitForJobPage(page, url, selector, normalMs = 600000, verificationMs = 600000) {
  page.setDefaultTimeout?.(60000)
  const target = new URL(url)
  const onJobs = u => u.origin === target.origin && u.pathname === target.pathname
  let deadline = Date.now() + normalMs
  let challenged = false
  let verificationStarted = false
  let lastCheck = 0
  let lastStage
  function stage(label) {
    if (lastStage !== label) {
      deliveryEvent(label)
      console.warn('[GGR_STATUS] ' + label)
    }
    lastStage = label
  }
  let generation = 0
  let user
  const requests = new WeakMap()
  function request(req) {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      generation++
      user = undefined
    }
    if (new URL(req.url()).pathname === '/wapi/zpuser/wap/getUserInfo.json' &&
        onJobs(new URL(page.url())) && !req.serviceWorker() && req.frame() === page.mainFrame()) {
      user = undefined
      requests.set(req, ++generation)
    }
  }
  function navigation(frame) {
    if (frame !== page.mainFrame()) return
    const current = new URL(page.url())
    if (onJobs(current)) {
      stage('JOBS')
      return
    }
    stage(current.pathname.endsWith('/verify.html') ? 'VERIFY' :
      current.pathname.endsWith('/security.html') ? 'SECURITY' : 'OTHER_PAGE')
    generation++
    user = undefined
    if (!challenged && current.origin === target.origin &&
        ['/web/passport/zp/verify.html', '/web/passport/zp/security.html', '/web/geek/safe-validate', '/web/geek/user-safe'].includes(current.pathname)) {
      challenged = true
      deadline = Date.now() + verificationMs
      console.warn('[job-page] 请在当前窗口手动完成 BOSS 验证，等待返回职位页')
    }
  }
  async function response(res) {
    const api = new URL(res.url())
    if (api.origin !== target.origin || api.pathname !== '/wapi/zpuser/wap/getUserInfo.json' ||
        requests.get(res.request()) !== generation || !onJobs(new URL(page.url()))) return
    const version = generation
    user = undefined
    const data = await res.json().catch(() => null)
    if (generation === version && typeof data?.code === 'number') {
      user = data
      stage(user.code === 0 ? 'LOGIN_OK' : 'LOGIN_PENDING')
    }
  }
  page.on('framenavigated', navigation)
  page.on('request', request)
  page.on('response', response)
  try {
    await page.goto(url, { waitUntil: 'commit', timeout: normalMs })
    while (Date.now() < deadline) {
      if (page.isClosed()) throw new Error('JOB_PAGE_CLOSED')
      const current = new URL(page.url())
      if (current.origin === target.origin && ['/web/common/403.html','/web/common/error.html'].includes(current.pathname)) {
        throw new Error('ACCESS_IS_DENIED')
      }
      if (current.origin === target.origin && current.pathname === '/web/passport/zp/verify.html' &&
          Date.now() - lastCheck > 15000) {
        lastCheck = Date.now()
        const state = await page.evaluate(() => {
          const el = document.querySelector('.verify-widget #rowCode')
          if (!el) return 'VERIFY_LOADING'
          if (document.querySelector('canvas, .geetest_panel, .geetest_box')) return 'VERIFY_CHALLENGE'
          if (el.querySelector('iframe')) return 'VERIFY_FRAME'
          return el.getClientRects().length ? 'VERIFY_VISIBLE' : 'VERIFY_HIDDEN'
        }).catch(() => 'VERIFY_NAVIGATING')
        stage(state)
      }
      if (!verificationStarted && current.origin === 'https://www.zhipin.com' &&
          current.origin === target.origin && current.pathname === '/web/passport/zp/verify.html' && page.locator) {
        const start = page.locator('.verify-widget #rowCode[ka="validate_button_click"]')
          .getByText(/^(?:点击进行验证|点击验证|点击开始验证|请点击此处进行验证|点击按钮进行验证|点击此处进行验证|请点击进行验证|点击按钮开始验证)$/).first()
        if (await start.isVisible().catch(() => false)) {
          verificationStarted = true
          stage('VERIFY_START')
          await start.click({timeout: 4000}).catch(() => stage('VERIFY_PENDING'))
        }
      }
      if (onJobs(current) && !user) stage('WAIT_LOGIN')
      if (onJobs(current) && user) {
        const version = generation
        const ready = await page.evaluate(css => {
          // The tab bar appears before the list request can redirect to security.html.
          if (document.readyState !== 'complete') return false
          const visible = key => !!document.querySelector(key)?.getClientRects().length
          if (css && !visible(css)) return false
          const list = document.querySelector('.page-jobs-main')?.__vue__?.jobList
          if (!Array.isArray(list)) return false
          return list.length > 0
            ? visible('.job-list-container .rec-job-list li.job-card-box')
            : visible('.recommend-result-job .job-empty-wrapper') && !visible('.job-rec-loading')
        }, selector)
          .catch(() => false)
        if (version !== generation) continue
        if (user.code === 7) return user
        if (ready && user.code === 0) {
          stage('LIST_READY')
          return user
        }
        stage('WAIT_LIST')
        if (ready && user.code !== 5012) throw new Error('JOB_PAGE_USER_INFO_ERROR')
      }
      await page.waitForTimeout(500)
    }
    throw new Error(challenged ? 'JOB_PAGE_VERIFY_TIMEOUT' : 'JOB_PAGE_LOAD_TIMEOUT')
  } catch (error) {
    if (page.isClosed()) throw new Error('JOB_PAGE_CLOSED')
    throw error
  } finally {
    page.off('request', request)
    page.off('response', response)
    page.off('framenavigated', navigation)
  }
}

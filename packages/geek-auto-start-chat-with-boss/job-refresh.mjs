// Listen before switching; an earlier in-flight response cannot satisfy this wait.
export async function refreshJobs(page, action, site) {
  const next = page.waitForRequest(req =>
    site.isUrl(req.url(), '/wapi/zpgeek/pc/recommend/job/list.json') ||
    site.isUrl(req.url(), '/wapi/zpgeek/search/joblist.json'),
  { timeout: 90000 }).catch(() => null)
  await action()
  const request = await next
  const response = await request?.response()
  const result = await response?.json().catch(() => null)
  const list = result?.zpData?.jobList
  if (result?.code !== 0 || !Array.isArray(list) || (list.length && !list[0]?.encryptJobId)) {
    throw new Error('JOB_LIST_REFRESH_FAILED')
  }
  await page.waitForFunction(first => {
    const current = document.querySelector('.page-jobs-main')?.__vue__?.jobList
    if (!Array.isArray(current)) return false
    return first ? current[0]?.encryptJobId === first :
      current.length === 0 && !!document.querySelector('.recommend-result-job .job-empty-wrapper')
  }, list[0]?.encryptJobId || null, { timeout: 90000 })
}

export async function checkJobSelection(page, source, city, id) {
  if (!await source.getIsCurrentActiveSource()) throw new Error('JOB_SOURCE_CHANGED')
  const ok = await page.evaluate(({city, id}) => {
    const q = key => document.querySelector(key)
    if (city && q('.filter-condition-inner [ka="switch_city_dialog_open"]')?.innerText.trim() !== city) return false
    if (!id) return true
    return q('.page-jobs-main')?.__vue__?.currentJob?.encryptJobId === id &&
      q('.job-detail-box')?.__vue__?.data?.jobInfo?.encryptId === id &&
      q('.job-detail-box .op-btn.op-btn-chat')?.innerText.trim() === '立即沟通'
  }, {city,id})
  if (!ok) throw new Error('JOB_SELECTION_CHANGED')
}

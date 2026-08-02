const defaultTimeout = 15000

export class ApiError extends Error {
  constructor(message, { status, code, payload } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.payload = payload
  }
}

// 带超时和统一错误解析的 fetch：非 2xx、非 JSON、空错误、无法连接、超时都抛出可展示的 ApiError。
// 注意：超时计时器必须覆盖“响应头到达 + 响应体完整读取”全过程，不能在拿到响应头后就清除，
// 否则服务端只返回部分响应体并保持连接不结束时，response.text() 会永久挂起。
export async function fetchJson(url, options = {}, timeout = defaultTimeout) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)

  let response
  let text
  try {
    response = await fetch(url, {
      ...options,
      signal: controller.signal
    })
    // 保持计时器活跃：服务端可能已返回 200 与 JSON 响应头，但只发送部分响应体并挂起连接。
    text = await response.text()
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('请求超时，请稍后重试', { code: 'timeout' })
    }
    throw new ApiError('无法连接到服务器，请稍后重试', { code: 'network' })
  } finally {
    clearTimeout(timer)
  }

  let data = null
  if (text.trim() !== '') {
    try {
      data = JSON.parse(text)
    } catch (e) {
      throw new ApiError('服务器返回了无效的响应', {
        status: response.status,
        code: 'invalidJson'
      })
    }
  }

  if (!response.ok) {
    const message = (data && data.error) || `请求失败（${response.status}）`
    throw new ApiError(message, {
      status: response.status,
      code: 'httpError',
      payload: data
    })
  }

  if (data === null) {
    throw new ApiError('服务器返回了空响应', {
      status: response.status,
      code: 'empty'
    })
  }

  return data
}

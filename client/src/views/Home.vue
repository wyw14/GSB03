<template>
  <div class="home-container">
    <div class="card secret-card">
      <div class="card-header">
        <span class="icon">💫</span>
        <h2>今日被宽恕的秘密</h2>
      </div>

      <div v-if="loading" class="loading">
        <div class="spinner"></div>
        <p>正在寻找一段温暖的秘密...</p>
      </div>

      <div v-else-if="loadError" class="empty-state">
        <span class="empty-icon">⚠️</span>
        <p>{{ message }}</p>
        <button class="btn btn-primary" @click="fetchRandomSecret">
          重试
        </button>
      </div>

      <div v-else-if="!hasSecret" class="empty-state">
        <span class="empty-icon">🌸</span>
        <p>{{ message }}</p>
        <button class="btn btn-primary" @click="goToConfess">
          分享第一个秘密
        </button>
      </div>

      <transition name="fade" v-else>
        <div class="secret-content" :key="secret?.id">
          <p class="secret-text">"{{ secret.content }}"</p>
          <div class="secret-footer">
            <span class="status-badge">{{ secret.status }}</span>
            <button class="btn btn-secondary refresh-btn" @click="fetchRandomSecret">
              🔄 换一个
            </button>
          </div>
          <p v-if="notice" class="notice">{{ notice }}</p>
        </div>
      </transition>

      <div class="card-actions">
        <button class="btn btn-primary" @click="goToConfess">
          我也想倾诉
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const loading = ref(true)
const hasSecret = ref(false)
const loadError = ref(false)
const secret = ref(null)
const message = ref('')
const notice = ref('')

async function fetchRandomSecret() {
  loading.value = true
  loadError.value = false
  notice.value = ''

  // 排除当前秘密：由服务端在多于一条时保证换到不同内容。
  const currentId = secret.value?.id
  const url = currentId
    ? `/api/secrets/random?exclude=${encodeURIComponent(currentId)}`
    : '/api/secrets/random'

  // 超时保护：覆盖从建立连接到读取完响应体的全过程。
  // fetch 在响应头到达时即 resolve，若响应体只传一部分就停住，
  // 只有让同一个超时持续到 response.json() 完成，才能中断卡住的读取。
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 8000)

  try {
    const response = await fetch(url, { signal: controller.signal })

    // 非 2xx：这是服务端错误，不能描述成网络故障。
    if (!response.ok) {
      loadError.value = true
      hasSecret.value = false
      let serverError = ''
      try {
        const errData = await response.json()
        serverError = errData && errData.error ? errData.error : ''
      } catch (parseErr) {
        // 读取错误响应体时若被超时中断，交给外层按超时处理。
        if (parseErr.name === 'AbortError') throw parseErr
        serverError = ''
      }
      message.value = serverError
        ? `服务器错误：${serverError}`
        : `服务器返回错误（${response.status}），请稍后重试`
      return
    }

    // 在同一超时保护下读取响应体。
    let data
    try {
      data = await response.json()
    } catch (parseErr) {
      // 响应体读取被超时中断：交给外层按超时处理。
      if (parseErr.name === 'AbortError') throw parseErr
      // 其余为非 JSON 或空响应体，这是响应格式问题，不能描述成网络故障。
      loadError.value = true
      hasSecret.value = false
      message.value = '服务器响应格式异常，请稍后重试'
      return
    }

    if (data.hasSecret) {
      // 传入的当前标识在服务端已不存在：说明当前秘密已失效。
      if (data.excludeStale) {
        notice.value = '当前秘密已失效，已为你重新加载'
      } else if (currentId && data.secret?.id === currentId) {
        // 仅一条时服务端会返回相同秘密：保留当前内容并提示暂无其它。
        notice.value = '暂时没有其它秘密了'
      }
      hasSecret.value = true
      secret.value = data.secret
    } else {
      hasSecret.value = false
      secret.value = null
      message.value = data.message || '还没有被宽恕的秘密，成为第一个分享的人吧'
    }
  } catch (err) {
    // fetch reject 或读取中断只对应超时中断与无法连接两类，按实际类型给出准确提示。
    loadError.value = true
    hasSecret.value = false
    message.value = err.name === 'AbortError'
      ? '服务器长时间无响应，请稍后重试'
      : '无法连接到服务器，请检查网络后重试'
  } finally {
    // 无论成功、失败还是超时都结束加载并清理定时器，避免永久卡在加载中。
    clearTimeout(timeoutId)
    loading.value = false
  }
}

function goToConfess() {
  router.push('/confess')
}

onMounted(() => {
  fetchRandomSecret()
})
</script>

<style scoped>
.home-container {
  width: 100%;
  max-width: 600px;
}

.secret-card {
  animation: slideUp 0.6s ease;
}

@keyframes slideUp {
  from {
    opacity: 0;
    transform: translateY(30px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.card-header {
  text-align: center;
  margin-bottom: 30px;
}

.icon {
  font-size: 48px;
  display: block;
  margin-bottom: 10px;
}

.card-header h2 {
  color: #333;
  font-size: 24px;
  font-weight: 600;
}

.loading {
  text-align: center;
  padding: 60px 20px;
  color: #666;
}

.spinner {
  width: 40px;
  height: 40px;
  border: 3px solid rgba(102, 126, 234, 0.3);
  border-top-color: #667eea;
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin: 0 auto 20px;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.empty-state {
  text-align: center;
  padding: 40px 20px;
}

.empty-icon {
  font-size: 64px;
  display: block;
  margin-bottom: 20px;
}

.empty-state p {
  color: #666;
  font-size: 16px;
  margin-bottom: 30px;
}

.secret-content {
  padding: 20px 0;
}

.secret-text {
  font-size: 20px;
  line-height: 1.8;
  color: #333;
  font-style: italic;
  text-align: center;
  margin-bottom: 30px;
  padding: 0 10px;
}

.secret-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 15px;
}

.notice {
  margin-top: 15px;
  text-align: center;
  color: #888;
  font-size: 14px;
}

.status-badge {
  background: linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%);
  color: #2d5a4a;
  padding: 8px 20px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 500;
}

.refresh-btn {
  padding: 8px 20px;
  font-size: 14px;
  color: #666;
  background: #f0f0f0;
  border: none;
  border-radius: 20px;
  cursor: pointer;
  transition: all 0.3s ease;
}

.refresh-btn:hover {
  background: #e0e0e0;
  transform: translateY(-1px);
}

.card-actions {
  margin-top: 40px;
  text-align: center;
  padding-top: 30px;
  border-top: 1px solid #eee;
}
</style>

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

      <div v-else-if="error" class="error-state">
        <span class="error-icon">⚠️</span>
        <p>{{ error }}</p>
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
            <button
              class="btn btn-secondary refresh-btn"
              @click="fetchRandomSecret"
              :disabled="switching"
            >
              <span v-if="switching" class="refresh-spinner"></span>
              🔄 换一个
            </button>
          </div>

          <transition name="fade">
            <div v-if="switchError" class="switch-error">
              <span class="switch-error-text">{{ switchError }}</span>
              <button class="btn btn-primary switch-retry-btn" @click="fetchRandomSecret">
                重试
              </button>
            </div>
          </transition>
        </div>
      </transition>

      <transition name="fade">
        <div v-if="infoMessage" class="info-toast">{{ infoMessage }}</div>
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
import { ref, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'

const requestTimeout = 15000
const infoDuration = 2500

const router = useRouter()
const loading = ref(true)
const switching = ref(false)
const hasSecret = ref(false)
const secret = ref(null)
const message = ref('')
const error = ref('')
const switchError = ref('')
const infoMessage = ref('')

let abortController = null
let infoTimer = null
// 请求序号：用于忽略被新请求取代的旧请求结果（包括主动 abort 产生的 AbortError）
let requestSeq = 0

function showInfo(text) {
  infoMessage.value = text
  if (infoTimer) clearTimeout(infoTimer)
  infoTimer = setTimeout(() => {
    infoMessage.value = ''
    infoTimer = null
  }, infoDuration)
}

async function fetchRandomSecret() {
  if (abortController) {
    abortController.abort()
  }

  const thisRequest = ++requestSeq
  // 记录请求前是否已有秘密，决定失败时是“初次加载失败”还是“切换失败保留上下文”
  const hadSecret = !!secret.value

  if (hadSecret) {
    switching.value = true
    switchError.value = ''
  } else {
    loading.value = true
    error.value = ''
  }

  abortController = new AbortController()
  const timeoutId = setTimeout(() => abortController.abort(), requestTimeout)

  try {
    const currentId = secret.value && secret.value.id
    const url = currentId
      ? `/api/secrets/random?exclude=${encodeURIComponent(currentId)}`
      : '/api/secrets/random'

    const response = await fetch(url, { signal: abortController.signal })
    const data = await response.json().catch(() => null)

    if (thisRequest !== requestSeq) return

    if (!response.ok) {
      throw new Error((data && data.error) || `请求失败（${response.status}）`)
    }
    if (!data || typeof data !== 'object') {
      throw new Error('服务器返回了无法解析的响应')
    }

    if (data.hasSecret && data.secret) {
      secret.value = data.secret
      hasSecret.value = true
      message.value = ''
      switchError.value = ''
      if (data.invalidId) {
        // 标识失效不算有效切换：提示并恢复为服务端返回的秘密
        showInfo(data.message || '当前秘密标识已失效，已为你重新选取')
      } else if (data.swapped === false) {
        // 仅有一条秘密：保留当前内容并提示
        showInfo(data.message || '暂无其它秘密')
      }
    } else {
      hasSecret.value = false
      secret.value = null
      switchError.value = ''
      message.value = data.message || '还没有被宽恕的秘密，成为第一个分享的人吧'
    }
  } catch (err) {
    // 被更新请求取代的旧结果直接忽略，不改动任何状态
    if (thisRequest !== requestSeq) return

    console.error('获取秘密失败:', err)
    let msg
    if (err.name === 'AbortError') {
      msg = '请求超时，请检查网络后重试'
    } else if (err.message === 'Failed to fetch') {
      msg = '无法连接到服务器，请确认服务已启动后重试'
    } else {
      msg = err.message || '获取秘密失败，请稍后重试'
    }

    if (hadSecret) {
      // 切换失败：保留秘密 A 与本次排除上下文，重试仍携带 A 的标识
      switchError.value = msg
    } else {
      // 初次加载失败：清空，按初次加载方式重试（不带 exclude）
      hasSecret.value = false
      secret.value = null
      error.value = msg
    }
  } finally {
    clearTimeout(timeoutId)
    if (thisRequest === requestSeq) {
      abortController = null
      loading.value = false
      switching.value = false
    }
  }
}

function goToConfess() {
  router.push('/confess')
}

onMounted(() => {
  fetchRandomSecret()
})

onUnmounted(() => {
  if (abortController) abortController.abort()
  if (infoTimer) clearTimeout(infoTimer)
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

.error-state {
  text-align: center;
  padding: 40px 20px;
}

.error-icon {
  font-size: 64px;
  display: block;
  margin-bottom: 20px;
}

.error-state p {
  color: #dc2626;
  font-size: 16px;
  margin-bottom: 30px;
  line-height: 1.6;
}

.info-toast {
  margin-top: 20px;
  padding: 12px 20px;
  background: #fef9c3;
  color: #854d0e;
  border-radius: 10px;
  font-size: 14px;
  text-align: center;
  border-left: 4px solid #eab308;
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.refresh-btn:hover {
  background: #e0e0e0;
  transform: translateY(-1px);
}

.refresh-btn:disabled {
  opacity: 0.7;
  cursor: not-allowed;
  transform: none;
}

.refresh-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(102, 102, 102, 0.3);
  border-top-color: #666;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.switch-error {
  margin-top: 20px;
  padding: 14px 18px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-left: 4px solid #dc2626;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.switch-error-text {
  color: #b91c1c;
  font-size: 14px;
  line-height: 1.5;
  flex: 1;
  min-width: 180px;
}

.switch-retry-btn {
  padding: 8px 20px;
  font-size: 14px;
  flex-shrink: 0;
}

.card-actions {
  margin-top: 40px;
  text-align: center;
  padding-top: 30px;
  border-top: 1px solid #eee;
}
</style>

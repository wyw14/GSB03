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

      <div v-else-if="loadError" class="error-state">
        <span class="error-icon">⚠️</span>
        <p class="error-text">{{ loadError }}</p>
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

      <template v-else>
        <div v-if="switchError" class="inline-error">
          <span class="inline-error-text">{{ switchError }}</span>
          <button class="btn btn-primary inline-retry-btn" @click="retrySwitch">
            重试
          </button>
        </div>

        <div v-if="staleNotice" class="stale-notice">
          <span class="stale-notice-text">{{ staleNotice }}</span>
          <button class="btn btn-primary inline-retry-btn" @click="reloadFromScratch">
            重新加载
          </button>
        </div>

        <transition name="fade">
          <div class="secret-content" :key="secret?.id">
            <p class="secret-text">"{{ secret.content }}"</p>
            <p v-if="infoMessage" class="info-message">{{ infoMessage }}</p>
            <div class="secret-footer">
              <span class="status-badge">{{ secret.status }}</span>
              <button
                class="btn btn-secondary refresh-btn"
                @click="fetchNext"
                :disabled="switching"
              >
                <span v-if="switching" class="btn-spinner-small"></span>
                🔄 换一个
              </button>
            </div>
          </div>
        </transition>
      </template>

      <div class="card-actions" v-if="hasSecret && !loading && !loadError">
        <button class="btn btn-primary" @click="goToConfess">
          我也想倾诉
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { fetchJson } from '../api.js'

const router = useRouter()
const loading = ref(true)
const switching = ref(false)
const hasSecret = ref(false)
const secret = ref(null)
const message = ref('')
const infoMessage = ref('')
// loadError：首次加载失败，整卡显示错误；switchError：换一个失败，保留当前秘密，只显示内联错误。
const loadError = ref('')
const switchError = ref('')
// staleNotice：当前秘密标识已在服务端失效（如数据被重置），明确提示并允许重新加载。
const staleNotice = ref('')

let alive = true
let requestId = 0

// mode: 'load' 首次/刷新整个列表；'switch' 换一个，失败时必须保留当前秘密和标识以便继续排除。
async function loadSecret(excludeId, mode) {
  const id = ++requestId
  const url = excludeId
    ? `/api/secrets/random?exclude=${encodeURIComponent(excludeId)}`
    : '/api/secrets/random'

  try {
    const data = await fetchJson(url)
    // 丢弃过期的请求结果，避免旧响应覆盖新状态。
    if (!alive || id !== requestId) return

    if (data && data.hasSecret && data.secret) {
      hasSecret.value = true
      secret.value = data.secret
      message.value = ''
      // 后端用 excludedMissing 标识当前排除的秘密已不存在；与“暂无其它秘密”的普通提示区分。
      if (data.excludedMissing) {
        staleNotice.value = data.message || '原来的秘密已不存在，已为你重新加载一条'
        infoMessage.value = ''
      } else {
        staleNotice.value = ''
        // 仅一条秘密时后端返回 message 表示暂无其它秘密。
        infoMessage.value = data.message || ''
      }
    } else {
      hasSecret.value = false
      secret.value = null
      message.value = (data && data.message) || '还没有秘密'
      infoMessage.value = ''
      staleNotice.value = ''
    }
    loadError.value = ''
    switchError.value = ''
  } catch (err) {
    if (!alive || id !== requestId) return
    if (mode === 'switch' && hasSecret.value && secret.value) {
      // 换一个失败：不清空当前秘密 A 及其 id，只显示可重试的内联错误，
      // 重试时仍带同一个 exclude，继续排除 A。
      switchError.value = (err && err.message) || '换一个失败，请稍后重试'
    } else {
      hasSecret.value = false
      secret.value = null
      infoMessage.value = ''
      staleNotice.value = ''
      loadError.value = (err && err.message) || '加载失败，请稍后重试'
    }
  }
}

async function fetchRandomSecret() {
  loading.value = true
  loadError.value = ''
  switchError.value = ''
  staleNotice.value = ''
  await loadSecret('', 'load')
  if (alive) loading.value = false
}

// “换一个”必须排除当前秘密；当前无效标识时仍按空排除请求随机一条。
async function fetchNext() {
  if (switching.value) return
  const currentId = secret.value && secret.value.id
  if (!currentId) {
    return fetchRandomSecret()
  }
  switching.value = true
  switchError.value = ''
  staleNotice.value = ''
  await loadSecret(currentId, 'switch')
  if (alive) switching.value = false
}

// 重试换一个：基于失败前保留的秘密 A 继续排除 A。
function retrySwitch() {
  if (secret.value && secret.value.id) {
    return fetchNext()
  }
  return fetchRandomSecret()
}

// 原秘密已失效时，从头重新加载一条（不带 exclude）。
function reloadFromScratch() {
  return fetchRandomSecret()
}

function goToConfess() {
  router.push('/confess')
}

onMounted(() => {
  fetchRandomSecret()
})

onBeforeUnmount(() => {
  alive = false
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
  font-size: 56px;
  display: block;
  margin-bottom: 16px;
}

.error-text {
  color: #b91c1c;
  font-size: 16px;
  margin-bottom: 24px;
}

.inline-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  background: #fef2f2;
  color: #b91c1c;
  padding: 12px 18px;
  border-radius: 12px;
  margin-bottom: 20px;
  border-left: 4px solid #dc2626;
}

.inline-error-text {
  font-size: 14px;
}

.inline-retry-btn {
  padding: 8px 20px;
  font-size: 14px;
  border-radius: 20px;
}

.stale-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  background: #fffbeb;
  color: #92400e;
  padding: 12px 18px;
  border-radius: 12px;
  margin-bottom: 20px;
  border-left: 4px solid #f59e0b;
}

.stale-notice-text {
  font-size: 14px;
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
  margin-bottom: 20px;
  padding: 0 10px;
}

.info-message {
  text-align: center;
  color: #666;
  font-size: 14px;
  margin-bottom: 20px;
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
  color: #333;
  background: #f0f0f0;
  border: 1px solid #d0d0d0;
  border-radius: 20px;
  cursor: pointer;
  transition: all 0.3s ease;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.refresh-btn:hover:not(:disabled) {
  background: #e0e0e0;
  transform: translateY(-1px);
}

.refresh-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-spinner-small {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(102, 126, 234, 0.3);
  border-top-color: #667eea;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.card-actions {
  margin-top: 40px;
  text-align: center;
  padding-top: 30px;
  border-top: 1px solid #eee;
}
</style>

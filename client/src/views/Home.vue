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
const secret = ref(null)
const message = ref('')
const error = ref('')
const notice = ref('')

const requestTimeout = 8000

async function fetchRandomSecret() {
  loading.value = true
  error.value = ''
  notice.value = ''

  // 超时主动中断，避免“长时间无响应”时页面永久转圈
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), requestTimeout)

  try {
    // 带上当前秘密 id，服务端有多条时会排除当前这条
    const currentId = secret.value && secret.value.id
    const url = currentId
      ? `/api/secrets/random?exclude=${encodeURIComponent(currentId)}`
      : '/api/secrets/random'

    const response = await fetch(url, { signal: controller.signal })

    // 非 JSON 或空错误响应不能直接当数据处理
    let data = null
    try {
      data = await response.json()
    } catch (e) {
      data = null
    }

    if (!response.ok) {
      throw new Error((data && data.error) || `服务器返回错误(${response.status})`)
    }
    if (!data || typeof data.hasSecret !== 'boolean') {
      throw new Error('服务器返回了无法识别的数据')
    }

    // 当前标识在服务端不存在：清掉旧标识并明确报错，重试时按首次加载重新拉取
    if (data.invalidExclude) {
      secret.value = null
      hasSecret.value = false
      throw new Error(data.message || '当前秘密已失效，请重新加载')
    }

    hasSecret.value = data.hasSecret
    if (data.hasSecret) {
      secret.value = data.secret
      message.value = ''
      // 库里只有当前这一条时保留内容，并提示暂无其它秘密
      if (data.noOther) {
        notice.value = data.message || '暂无其它秘密'
      }
    } else {
      secret.value = null
      message.value = data.message || '还没有被宽恕的秘密'
    }
  } catch (err) {
    console.error('获取秘密失败:', err)
    hasSecret.value = false
    if (err.name === 'AbortError') {
      error.value = '服务器长时间无响应，请检查服务后重试'
    } else if (err instanceof TypeError) {
      error.value = '无法连接到服务器，请确认服务已启动后重试'
    } else {
      error.value = err.message || '加载失败，请稍后重试'
    }
  } finally {
    clearTimeout(timer)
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

.error-state {
  text-align: center;
  padding: 40px 20px;
}

.error-icon {
  font-size: 48px;
  display: block;
  margin-bottom: 16px;
}

.error-state p {
  color: #dc2626;
  font-size: 15px;
  margin-bottom: 24px;
  line-height: 1.6;
}

.notice {
  margin-top: 20px;
  text-align: center;
  color: #b45309;
  font-size: 14px;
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

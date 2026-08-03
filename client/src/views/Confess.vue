<template>
  <div class="confess-container">
    <ForgivenessAnimation
      :visible="showAnimation"
      @complete="handleAnimationComplete"
    />

    <div class="card confess-card" v-if="!showAnimation && !showComplete">
      <div class="card-header">
        <span class="icon">🕊️</span>
        <h2>倾诉你的秘密</h2>
        <p class="subtitle">这里是一个安全的空间，你的秘密将被匿名保存并宽恕</p>
      </div>

      <div class="form-group">
        <textarea
          v-model="secretContent"
          class="secret-input"
          placeholder="在这里写下你想说的话...&#10;&#10;也许是一件愧疚的事，&#10;也许是一个深藏的秘密，&#10;也许只是想找个地方倾诉..."
          rows="8"
          :disabled="submitting"
        ></textarea>
        <div class="char-count" :class="{ 'over-limit': isOverLimit }">
          {{ trimmedLength }} / 500
        </div>
      </div>

      <div v-if="isOverLimit" class="error-message">
        内容已超出500字上限，请删减后再提交
      </div>
      <div v-else-if="error" class="error-message">
        {{ error }}
      </div>

      <div class="form-actions">
        <button
          class="btn btn-primary submit-btn"
          @click="submitSecret"
          :disabled="submitting || trimmedLength === 0 || isOverLimit"
        >
          <span v-if="submitting">
            <span class="btn-spinner"></span>
            提交中...
          </span>
          <span v-else>
            🌸 获得宽恕
          </span>
        </button>
      </div>

      <div class="tips">
        <p>💡 提示：你的秘密会被匿名保存，没有人会知道是谁分享的</p>
        <p>🌈 提交后，它将被自动标记为「已宽恕」</p>
      </div>
    </div>

    <div class="card complete-card" v-else-if="showComplete">
      <div class="complete-content">
        <span class="complete-icon">💜</span>
        <h2>宽恕已完成</h2>
        <p>你的秘密已经被温柔地保存</p>
        <p>愿你获得内心的平静</p>
        <div class="complete-actions">
          <button class="btn btn-secondary" @click="resetForm">
            再分享一个
          </button>
          <button class="btn btn-primary" @click="goHome">
            回到首页
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import ForgivenessAnimation from '../components/ForgivenessAnimation.vue'

const router = useRouter()
const secretContent = ref('')
const submitting = ref(false)
const error = ref('')
const showAnimation = ref(false)
const showComplete = ref(false)

// 每次提交会话一个标识：仅当去除首尾空白后的内容未变时才复用原标识（视为同一次重试），
// 内容一旦改变，第一次发送就换新标识，不必等冲突后再点一次
let clientRequestId = crypto.randomUUID()
let lastSubmittedContent = null

const submitTimeout = 8000

// 与服务端口径一致：先去除首尾空白，再按可见完整字符计数，
// 避免生僻汉字、组合表情因内部编码被算成多个字
const graphemeSegmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
function countGraphemes(text) {
  let count = 0
  for (const segment of graphemeSegmenter.segment(text)) {
    count++
  }
  return count
}
const trimmedLength = computed(() => countGraphemes(secretContent.value.trim()))
const isOverLimit = computed(() => trimmedLength.value > 500)

async function submitSecret() {
  if (trimmedLength.value === 0) {
    error.value = '请输入你想倾诉的内容'
    return
  }

  if (isOverLimit.value) {
    error.value = '内容不能超过500字'
    return
  }

  submitting.value = true
  error.value = ''

  const trimmed = secretContent.value.trim()
  // 内容变了就是新提交，发送前就换新标识
  if (trimmed !== lastSubmittedContent) {
    clientRequestId = crypto.randomUUID()
  }
  lastSubmittedContent = trimmed

  // 超时覆盖整个请求与完整响应体读取，避免服务端只回部分响应时永久“提交中”
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), submitTimeout)

  try {
    const response = await fetch('/api/secrets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: secretContent.value,
        clientRequestId
      }),
      signal: controller.signal
    })

    let data = null
    try {
      data = await response.json()
    } catch (e) {
      if (e.name === 'AbortError') {
        throw e
      }
      // 非 JSON 响应统一走下方失败分支
    }

    if (response.ok && data) {
      // 成功后立刻解除提交中状态，避免动画结束后按钮永久停在“提交中”
      submitting.value = false
      showAnimation.value = true
    } else if (response.status === 409) {
      // 标识与内容冲突：保留当前文字、不播放动画，换新标识后允许作为新提交重发
      error.value = (data && data.error) || '提交冲突，请重新提交'
      submitting.value = false
      clientRequestId = crypto.randomUUID()
      lastSubmittedContent = null
    } else {
      error.value = (data && data.error) || '提交失败，请稍后重试'
      submitting.value = false
    }
  } catch (err) {
    console.error('提交失败:', err)
    // 超时不确定服务端是否已保存：保留文字与原标识，同内容重试仍按同一次提交去重
    error.value = err.name === 'AbortError'
      ? '服务器响应超时，请稍后重试'
      : '无法连接到服务器，请稍后重试'
    submitting.value = false
  } finally {
    clearTimeout(timer)
  }
}

function handleAnimationComplete() {
  showAnimation.value = false
  showComplete.value = true
}

function resetForm() {
  secretContent.value = ''
  showComplete.value = false
  error.value = ''
  submitting.value = false
  // “再分享一个”始终是一次全新提交
  clientRequestId = crypto.randomUUID()
  lastSubmittedContent = null
}

function goHome() {
  router.push('/')
}
</script>

<style scoped>
.confess-container {
  width: 100%;
  max-width: 600px;
}

.confess-card {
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
  font-size: 56px;
  display: block;
  margin-bottom: 15px;
}

.card-header h2 {
  color: #333;
  font-size: 28px;
  font-weight: 600;
  margin-bottom: 10px;
}

.subtitle {
  color: #666;
  font-size: 15px;
  line-height: 1.6;
}

.form-group {
  margin-bottom: 25px;
  position: relative;
}

.secret-input {
  width: 100%;
  padding: 20px;
  border: 2px solid #e0e0e0;
  border-radius: 15px;
  font-size: 16px;
  font-family: inherit;
  resize: none;
  transition: all 0.3s ease;
  line-height: 1.8;
  background: #fafafa;
}

.secret-input:focus {
  outline: none;
  border-color: #667eea;
  background: white;
  box-shadow: 0 0 0 4px rgba(102, 126, 234, 0.1);
}

.secret-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.secret-input::placeholder {
  color: #aaa;
  line-height: 1.8;
}

.char-count {
  position: absolute;
  bottom: 10px;
  right: 15px;
  font-size: 13px;
  color: #999;
}

.char-count.over-limit {
  color: #dc2626;
  font-weight: 600;
}

.error-message {
  background: #fef2f2;
  color: #dc2626;
  padding: 12px 20px;
  border-radius: 10px;
  margin-bottom: 20px;
  font-size: 14px;
  border-left: 4px solid #dc2626;
}

.form-actions {
  text-align: center;
  margin-bottom: 30px;
}

.submit-btn {
  min-width: 200px;
  font-size: 18px;
  padding: 15px 40px;
}

.btn-spinner {
  display: inline-block;
  width: 18px;
  height: 18px;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: white;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
  margin-right: 8px;
  vertical-align: middle;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.tips {
  background: linear-gradient(135deg, #fef9e7 0%, #fdf2e9 100%);
  padding: 20px;
  border-radius: 15px;
  border-left: 4px solid #f59e0b;
}

.tips p {
  color: #78350f;
  font-size: 14px;
  margin-bottom: 8px;
  line-height: 1.6;
}

.tips p:last-child {
  margin-bottom: 0;
}

.complete-card {
  animation: fadeIn 0.5s ease;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.complete-content {
  text-align: center;
  padding: 30px 20px;
}

.complete-icon {
  font-size: 72px;
  display: block;
  margin-bottom: 20px;
  animation: bounce 1s ease infinite;
}

@keyframes bounce {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-10px); }
}

.complete-content h2 {
  color: #333;
  font-size: 28px;
  margin-bottom: 15px;
}

.complete-content p {
  color: #666;
  font-size: 16px;
  margin-bottom: 10px;
}

.complete-actions {
  margin-top: 40px;
  display: flex;
  gap: 15px;
  justify-content: center;
  flex-wrap: wrap;
}

/* 完成页是白色卡片，全局半透明白字按钮看不清，这里换成浅底深字 */
.complete-actions .btn-secondary {
  background: #f0f0f0;
  color: #666;
  border: none;
  backdrop-filter: none;
}

.complete-actions .btn-secondary:hover {
  background: #e0e0e0;
  transform: translateY(-1px);
}
</style>

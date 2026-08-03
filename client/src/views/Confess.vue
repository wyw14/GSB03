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
          :class="{ 'input-error': overLimit }"
          placeholder="在这里写下你想说的话...&#10;&#10;也许是一件愧疚的事，&#10;也许是一个深藏的秘密，&#10;也许只是想找个地方倾诉..."
          rows="8"
          :disabled="submitting"
        ></textarea>
        <div class="char-count" :class="{ 'count-over': overLimit }">
          {{ trimmedLength }} / 500
        </div>
      </div>

      <div v-if="validationError || error" class="error-message">
        {{ validationError || error }}
      </div>

      <div class="form-actions">
        <button
          class="btn btn-primary submit-btn"
          @click="submitSecret"
          :disabled="submitting || trimmedLength === 0 || overLimit"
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

    <div class="card complete-card" v-else-if="showComplete && !showAnimation">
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
import { ref, computed, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import ForgivenessAnimation from '../components/ForgivenessAnimation.vue'
import { countGraphemes } from '../utils/grapheme'

const maxLength = 500
const requestTimeout = 15000

const router = useRouter()
const secretContent = ref('')
const submitting = ref(false)
const error = ref('')
const showAnimation = ref(false)
const showComplete = ref(false)

let abortController = null
let submissionId = newSubmissionId()
let lastAttemptedContent = ''

const trimmedLength = computed(() => countGraphemes(secretContent.value.trim()))
const overLimit = computed(() => trimmedLength.value > maxLength)

const validationError = computed(() => {
  if (secretContent.value.length > 0 && trimmedLength.value === 0) {
    return '内容不能为纯空白'
  }
  if (overLimit.value) {
    return `内容不能超过${maxLength}字（当前${trimmedLength.value}字）`
  }
  return ''
})

function newSubmissionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

async function submitSecret() {
  if (submitting.value) return
  if (trimmedLength.value === 0) {
    error.value = '请输入你想倾诉的内容'
    return
  }
  if (overLimit.value) {
    error.value = `内容不能超过${maxLength}字`
    return
  }

  const trimmed = secretContent.value.trim()

  // 内容自上次尝试后发生变化时，视为全新提交并生成新的提交标识
  if (lastAttemptedContent && trimmed !== lastAttemptedContent) {
    submissionId = newSubmissionId()
  }
  lastAttemptedContent = trimmed

  submitting.value = true
  error.value = ''

  abortController = new AbortController()
  const timeoutId = setTimeout(() => abortController.abort(), requestTimeout)

  let headersReceived = false

  try {
    const response = await fetch('/api/secrets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: secretContent.value,
        submissionId
      }),
      signal: abortController.signal
    })
    headersReceived = true

    let data = null
    try {
      data = await response.json()
    } catch (parseErr) {
      // 超时中断发生在响应体读取阶段时，AbortError 必须向上抛给外层 catch，
      // 不能被当成普通 JSON 解析失败，否则会误报“提交失败（200）”
      if (parseErr.name === 'AbortError') throw parseErr
      // 响应头已到（可能是 200）但响应体不完整或不是合法 JSON
      if (response.ok) {
        error.value = '服务器响应未完整返回，请重试'
      } else {
        error.value = `服务器返回了无法解析的响应（${response.status}）`
      }
      submitting.value = false
      return
    }

    if (response.ok && data && data.success) {
      showAnimation.value = true
    } else if (response.status === 409) {
      // 提交标识与已有内容冲突：保留当前文字，结束提交中，不播放动画
      // 生成新标识，允许用户立即用新标识重新提交
      submissionId = newSubmissionId()
      lastAttemptedContent = ''
      error.value = (data && data.error) || '提交冲突，请重新提交'
      submitting.value = false
    } else {
      error.value = (data && data.error) || `提交失败（${response.status}），请稍后重试`
      submitting.value = false
    }
  } catch (err) {
    console.error('提交失败:', err)
    if (err.name === 'AbortError') {
      // 响应头已收到但体未读完时超时，明确告知响应未完整返回
      error.value = headersReceived
        ? '请求超时，服务器响应未完整返回，请重试'
        : '请求超时，请稍后重试'
    } else if (err.message === 'Failed to fetch') {
      error.value = '无法连接到服务器，请稍后重试'
    } else {
      error.value = err.message || '提交失败，请稍后重试'
    }
    submitting.value = false
  } finally {
    clearTimeout(timeoutId)
    abortController = null
  }
}

function handleAnimationComplete() {
  // 动画组件已在隐藏时自行清理定时器，这里仅做一次受守卫的状态迁移
  if (!showAnimation.value) return
  showAnimation.value = false
  showComplete.value = true
  submitting.value = false
}

function resetForm() {
  secretContent.value = ''
  showComplete.value = false
  showAnimation.value = false
  error.value = ''
  submitting.value = false
  // "再分享一个"始终开始一次全新的提交
  submissionId = newSubmissionId()
  lastAttemptedContent = ''
}

function goHome() {
  router.push('/')
}

onUnmounted(() => {
  if (abortController) {
    abortController.abort()
    abortController = null
  }
})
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

/* 完成卡片为白底，全局 btn-secondary 的白字透明白底在此不可见，需覆盖为实色 */
.complete-card .btn-secondary {
  background: #f3f4f6;
  color: #4b5563;
  border: 1px solid #d1d5db;
  backdrop-filter: none;
}

.complete-card .btn-secondary:hover {
  background: #e5e7eb;
  transform: translateY(-2px);
}

.complete-card .btn-primary {
  box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
}

.input-error {
  border-color: #dc2626 !important;
  background: #fef2f2 !important;
}

.count-over {
  color: #dc2626;
  font-weight: 600;
}
</style>

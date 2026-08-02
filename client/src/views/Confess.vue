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
        <div class="char-count" :class="{ 'over-limit': trimmedLength > maxLength }">
          {{ trimmedLength }} / {{ maxLength }}
        </div>
      </div>

      <div v-if="error" class="error-message">
        {{ error }}
      </div>

      <div class="form-actions">
        <button
          class="btn btn-primary submit-btn"
          @click="submitSecret"
          :disabled="submitting || !secretContent.trim() || trimmedLength > maxLength"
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
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useRouter, onBeforeRouteLeave } from 'vue-router'
import ForgivenessAnimation from '../components/ForgivenessAnimation.vue'

const router = useRouter()
const secretContent = ref('')
const submitting = ref(false)
const error = ref('')
const showAnimation = ref(false)
const showComplete = ref(false)

const maxLength = 500

// 按用户实际看到的完整字符（字素簇）计数，与服务端一致：
// 带肤色的表情、旗帜、家庭组合等由多个码点组成的表情只算一个字符。
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function countGraphemes(str) {
  let count = 0
  for (const _segment of graphemeSegmenter.segment(str)) {
    count++
  }
  return count
}

// 与服务端一致：先去除首尾空白，再按完整字符计数。
const trimmedLength = computed(() => countGraphemes(secretContent.value.trim()))
const overLimitMessage = `内容不能超过${maxLength}字`

// 幂等提交标识：仅当去除首尾空白后的内容与上次提交完全一致时，才复用同一标识作为重试；
// 内容发生变化即视为新的提交，生成新的标识，避免服务端把旧记录当作本次结果返回。
let pendingSubmissionId = null
let pendingContent = null

// 刚超过 500 字时立即在错误区说明原因，恢复到 500 字以内时及时清除该提示。
watch(trimmedLength, (len) => {
  if (len > maxLength) {
    error.value = overLimitMessage
  } else if (error.value === overLimitMessage) {
    error.value = ''
  }
})

async function submitSecret() {
  const trimmed = secretContent.value.trim()
  if (!trimmed) {
    error.value = '请输入你想倾诉的内容'
    return
  }

  if (countGraphemes(trimmed) > maxLength) {
    error.value = `内容不能超过${maxLength}字`
    return
  }

  // 内容不变则复用标识（同一次重试），内容改变则生成新标识（新的提交）。
  if (!pendingSubmissionId || pendingContent !== trimmed) {
    pendingSubmissionId = crypto.randomUUID()
    pendingContent = trimmed
  }

  submitting.value = true
  error.value = ''

  // 超时保护：覆盖请求建立、响应头到达与完整响应体读取的全过程。
  // fetch 在响应头到达时即 resolve，若服务端只发送部分响应体后保持连接，
  // 只有让同一个超时持续到 response.json() 完成，才能中断卡住的读取，避免永远停在“提交中”。
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 8000)

  try {
    const response = await fetch('/api/secrets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: secretContent.value,
        submissionId: pendingSubmissionId
      }),
      signal: controller.signal
    })

    let data = null
    try {
      data = await response.json()
    } catch (parseErr) {
      // 读取响应体被超时中断：交给外层按超时处理。
      if (parseErr.name === 'AbortError') throw parseErr
      // 其余为非 JSON 或空响应体：不伪装成成功，给出明确错误。
      data = null
    }

    if (response.ok && data && data.success) {
      showAnimation.value = true
    } else if (response.status === 409) {
      // 同一标识对应了不同内容：保留当前文字、结束提交、不播放动画，
      // 清除标识以便下次用全新标识重新提交。
      pendingSubmissionId = null
      pendingContent = null
      error.value = (data && data.error) || '提交冲突，请重新提交'
      submitting.value = false
    } else {
      error.value = (data && data.error) || '提交失败，请稍后重试'
      submitting.value = false
    }
  } catch (err) {
    // 超时或传输中断：保留当前文字、结束等待、不播放动画。
    // 保留 pendingSubmissionId，内容不变时重试仍复用同一标识，避免重复保存。
    if (err.name === 'AbortError') {
      error.value = '服务器长时间无响应，请稍后重试'
    } else {
      error.value = '无法连接到服务器，请稍后重试'
    }
    submitting.value = false
  } finally {
    clearTimeout(timeoutId)
  }
}

function handleAnimationComplete() {
  // 动画结束：隐藏动画并进入完成页；submitting 归位以便下次提交。
  showAnimation.value = false
  showComplete.value = true
  submitting.value = false
}

function resetForm() {
  // “再分享一个”始终开始一次全新的提交，清空内容与提交标识。
  secretContent.value = ''
  showComplete.value = false
  showAnimation.value = false
  error.value = ''
  submitting.value = false
  pendingSubmissionId = null
  pendingContent = null
}

function goHome() {
  router.push('/')
}

// 路由离开前隐藏动画，触发子组件清除定时器，避免迟到回调改动已卸载页面的状态。
onBeforeRouteLeave(() => {
  showAnimation.value = false
})

onBeforeUnmount(() => {
  showAnimation.value = false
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

/* 完成页在白色卡片上：覆盖全局 btn-secondary 的白字白底样式，保证按钮清晰可见。 */
.complete-actions .btn-secondary {
  background: #f0f0f0;
  color: #4a4a4a;
  border: 1px solid #d0d0d0;
}

.complete-actions .btn-secondary:hover {
  background: #e4e4e4;
}
</style>

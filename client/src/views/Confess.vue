<template>
  <div class="confess-container">
    <ForgivenessAnimation
      :visible="phase === 'animation'"
      @complete="handleAnimationComplete"
    />

    <div class="card confess-card" v-if="phase === 'form'">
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
        <div class="char-count" :class="{ over: isOverLimit }">
          {{ trimmedLength }} / 500
        </div>
      </div>

      <div v-if="overLimitError" class="error-message">
        {{ overLimitError }}
      </div>

      <div v-if="submitError" class="error-message">
        {{ submitError }}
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

    <div class="card complete-card" v-else-if="phase === 'complete'">
      <div class="complete-content">
        <span class="complete-icon">💜</span>
        <h2>宽恕已完成</h2>
        <p>你的秘密已经被温柔地保存</p>
        <p>愿你获得内心的平静</p>
        <div class="complete-actions">
          <button class="btn btn-secondary-on-card" @click="resetForm">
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
import { ref, computed, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import ForgivenessAnimation from '../components/ForgivenessAnimation.vue'
import { fetchJson } from '../api.js'
import { countGraphemes } from '../grapheme.js'

const maxLength = 500

const router = useRouter()
const secretContent = ref('')
const submitting = ref(false)
// submitError 仅用于服务端/网络错误；超限提示由 overLimitError 计算属性即时驱动，
// 输入回到 500 字以内时自动清除，无需手动重置。
const submitError = ref('')
// 单一来源控制当前视图：form -> animation -> complete，避免互斥标志位错位。
const phase = ref('form')

// 按用户实际看到的完整字符计数（grapheme cluster），与服务端最终校验一致。
const trimmedContent = computed(() => secretContent.value.trim())
const trimmedLength = computed(() => countGraphemes(trimmedContent.value))
const isOverLimit = computed(() => trimmedLength.value > maxLength)
const overLimitError = computed(() =>
  isOverLimit.value
    ? `内容不能超过${maxLength}字（当前有效字数${trimmedLength.value}字）`
    : ''
)

let alive = true
// currentRequestId 绑定当前这组提交内容；只有内容完全一致时才作为同一次重试复用。
let currentRequestId = newRequestId()
// lastSubmittedContent 记录该 requestId 上一次实际提交的（去空白后）内容，
// 用于检测内容是否变化：变化后必须换新的 requestId，避免命中旧提交的幂等结果。
let lastSubmittedContent = ''

function newRequestId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
}

async function submitSecret() {
  if (submitting.value) return

  if (trimmedLength.value === 0) {
    submitError.value = '请输入你想倾诉的内容'
    return
  }

  if (isOverLimit.value) {
    // 按钮已禁用，这里兜底；提示文字由 overLimitError 实时显示。
    return
  }

  const contentToSubmit = trimmedContent.value

  // 内容与该 requestId 上次提交的内容不一致时，视为一次全新提交，换新标识，
  // 避免超时重试后内容已改成 B 却沿用上一次的 requestId 而拿到 A 的结果。
  if (lastSubmittedContent !== contentToSubmit) {
    currentRequestId = newRequestId()
  }
  lastSubmittedContent = contentToSubmit

  submitting.value = true
  submitError.value = ''

  try {
    const data = await fetchJson('/api/secrets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: secretContent.value,
        requestId: currentRequestId
      })
    })

    if (!alive) return
    // 成功后立刻解除提交态，再进入动画；动画结束再进入完成页。
    // 成功结果（含服务端实际保存的 secret）必须对应本次提交的内容。
    if (data && data.secret && data.secret.content !== contentToSubmit) {
      // 防御：服务端返回的内容与本次提交不一致，不进入完成页。
      submitError.value = '保存结果与提交内容不一致，请重新提交'
      currentRequestId = newRequestId()
      lastSubmittedContent = ''
      submitting.value = false
      return
    }
    submitting.value = false
    phase.value = 'animation'
  } catch (err) {
    if (!alive) return
    console.error('提交失败:', err)
    const status = err && err.status
    if (status === 409) {
      // 幂等冲突：同一标识携带了不同内容。保留当前文字，结束提交中，不播放动画，
      // 换一个新的提交标识，允许用户立即重新提交。
      currentRequestId = newRequestId()
      lastSubmittedContent = ''
    }
    submitError.value = (err && err.message) || '提交失败，请稍后重试'
    submitting.value = false
  }
}

function handleAnimationComplete() {
  if (!alive) return
  phase.value = 'complete'
}

function resetForm() {
  // “再分享一个”始终开始一次全新的提交，包括全新的提交标识。
  secretContent.value = ''
  submitError.value = ''
  submitting.value = false
  phase.value = 'form'
  currentRequestId = newRequestId()
  lastSubmittedContent = ''
}

function goHome() {
  phase.value = 'form'
  secretContent.value = ''
  submitError.value = ''
  submitting.value = false
  currentRequestId = newRequestId()
  lastSubmittedContent = ''
  router.push('/')
}

onBeforeUnmount(() => {
  // 组件卸载（路由切换）时标记失活，避免迟到的动画/请求回调修改状态。
  alive = false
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

.char-count.over {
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

/* 白色卡片上的次级按钮：必须清晰可见，不能再使用基于白色背景的半透明样式。 */
.btn-secondary-on-card {
  background: #f0f0f0;
  color: #333;
  border: 1px solid #d0d0d0;
  padding: 12px 32px;
  border-radius: 25px;
  font-size: 16px;
  cursor: pointer;
  transition: all 0.3s ease;
  font-weight: 500;
}

.btn-secondary-on-card:hover {
  background: #e0e0e0;
  transform: translateY(-2px);
}
</style>

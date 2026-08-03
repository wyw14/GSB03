const express = require('express');
const cors = require('cors');
const { createStore, DataError, maxContentLength, countGraphemes } = require('./store');

// 纯本地服务：只允许无 Origin 的请求（如 curl、Vite 代理转发）与本地回环前端，
// 不向任意外部 Origin 开放跨域读写。
function isAllowedOrigin(origin) {
  if (!origin) return true; // 无 Origin（服务端调用、同源、代理）放行
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch (err) {
    return false;
  }
}

// 应用创建与数据存取、实际监听分离：dataFile 可注入，便于测试使用临时文件。
function createApp({ dataFile } = {}) {
  if (!dataFile) {
    throw new Error('createApp 需要 dataFile');
  }

  const store = createStore(dataFile);
  store.ensureFile();

  const app = express();

  app.use(cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    }
  }));

  // JSON 解析失败（畸形 JSON）由下方错误中间件统一转成 4xx，不泄露堆栈。
  app.use(express.json());

  app.post('/api/secrets', (req, res) => {
    try {
      const body = req.body;
      // 字段缺失、null、布尔值、数字、数组、对象都必须是明确的字符串，否则 4xx。
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return res.status(400).json({ error: '请求格式不正确' });
      }
      const { content } = body;
      if (typeof content !== 'string') {
        return res.status(400).json({ error: '秘密内容必须是文本' });
      }

      // submissionId 可选：存在时必须是字符串，用于同一次提交的幂等重试。
      const { submissionId } = body;
      if (submissionId !== undefined && typeof submissionId !== 'string') {
        return res.status(400).json({ error: '提交标识格式不正确' });
      }

      // 统一按去除首尾空白后的实际保存内容计数，且按完整字符（字素簇）计。
      const trimmed = content.trim();
      if (!trimmed) {
        return res.status(400).json({ error: '秘密内容不能为空' });
      }
      if (countGraphemes(trimmed) > maxContentLength) {
        return res.status(400).json({ error: `内容不能超过${maxContentLength}字` });
      }

      const result = store.addSecret(trimmed, submissionId || null);
      // 同一提交标识携带不同内容：冲突，返回 4xx，不改动存档，不冒充旧记录成功。
      if (result.outcome === 'conflict') {
        return res.status(409).json({ error: '提交标识已用于不同内容，请使用新的提交重试' });
      }
      // created 与 duplicate（相同内容重试）都返回本次实际保存的记录。
      // submissionId 仅用于服务端判重与冲突，不随成功响应对外暴露，保持原有公开字段。
      const { id, content: savedContent, status, createdAt } = result.secret;
      res.json({
        success: true,
        message: '你的秘密已被宽恕',
        secret: { id, content: savedContent, status, createdAt }
      });
    } catch (error) {
      // 数据文件损坏返回明确 4xx（不改动存档）；其它异常返回不含堆栈的 500。
      if (error instanceof DataError) {
        return res.status(500).json({ error: '数据暂时不可用，请稍后重试' });
      }
      return res.status(500).json({ error: '服务器内部错误' });
    }
  });

  app.get('/api/secrets/random', (req, res) => {
    try {
      const secrets = store.readSecrets();
      const forgivenSecrets = secrets.filter(s => s && s.status === '已宽恕');

      if (forgivenSecrets.length === 0) {
        return res.json({
          hasSecret: false,
          message: '还没有被宽恕的秘密，成为第一个分享的人吧'
        });
      }

      // 支持 exclude：有多条时排除当前秘密；仅一条时忽略 exclude。
      const excludeId = typeof req.query.exclude === 'string' ? req.query.exclude : null;
      // 标识传入的当前秘密是否已不存在，供前端提示“当前秘密已失效”。
      const excludeStale = excludeId !== null && !forgivenSecrets.some(s => s.id === excludeId);

      let pool = forgivenSecrets;
      if (excludeId && forgivenSecrets.length > 1) {
        const filtered = forgivenSecrets.filter(s => s.id !== excludeId);
        if (filtered.length > 0) pool = filtered;
      }

      const randomSecret = pool[Math.floor(Math.random() * pool.length)];
      res.json({
        hasSecret: true,
        excludeStale,
        secret: {
          id: randomSecret.id,
          content: randomSecret.content,
          status: randomSecret.status
        }
      });
    } catch (error) {
      if (error instanceof DataError) {
        return res.status(500).json({ error: '数据暂时不可用，请稍后重试' });
      }
      return res.status(500).json({ error: '服务器内部错误' });
    }
  });

  app.get('/api/health', (req, res) => {
    // 只读地反映数据文件是否可用：损坏时返回非 2xx，恢复后自动恢复正常。
    try {
      store.readSecrets();
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    } catch (error) {
      res.status(503).json({ status: 'error', error: '数据文件不可用' });
    }
  });

  // 兜底错误中间件：畸形 JSON（express.json 抛出）等在此转为 4xx，且不泄露堆栈或本地路径。
  app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      return res.status(400).json({ error: '请求体不是合法的 JSON' });
    }
    return res.status(500).json({ error: '服务器内部错误' });
  });

  return app;
}

module.exports = { createApp };

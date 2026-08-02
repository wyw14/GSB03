const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const maxContentLength = 500;

// 按用户实际看到的完整字符（grapheme cluster）计数，
// 避免生僻汉字、带肤色/旗帜/家庭组合表情因 UTF-16 内部编码被算成多个字
const graphemeSegmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
function countGraphemes(text) {
  let count = 0;
  for (const segment of graphemeSegmenter.segment(text)) {
    count++;
  }
  return count;
}

// clientRequestId 只用于内部去重，对外响应不暴露
function toPublicSecret(secret) {
  return {
    id: secret.id,
    content: secret.content,
    status: secret.status,
    createdAt: secret.createdAt
  };
}

// 应用创建与监听分离，测试可注入 storage 并自行监听临时端口
function createApp({ storage }) {
  const app = express();

  // 纯本地服务：放行无 Origin 请求（Vite 代理/同源/命令行）与本地前端，拒绝任意外部跨域来源
  app.use(cors({
    origin(origin, callback) {
      if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      callback(null, false);
    }
  }));

  app.use(express.json());

  // express.json 解析失败默认会抛 HTML 错误页，这里统一转为可解析的 4xx JSON
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: '请求体不是合法的 JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求体过大' });
    }
    next(err);
  });

  function handleStorageError(res, error, action) {
    if (error && error.name === 'StorageError') {
      console.error(`${action}时数据存储异常:`, error.message);
      return res.status(503).json({ error: '数据存储暂时不可用，请稍后重试' });
    }
    console.error(`${action}时出错:`, error);
    return res.status(500).json({ error: '服务器内部错误' });
  }

  app.post('/api/secrets', (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: '请求格式不正确' });
      }

      const { content, clientRequestId } = body;
      if (content === undefined || content === null) {
        return res.status(400).json({ error: '缺少 content 字段' });
      }
      if (typeof content !== 'string') {
        return res.status(400).json({ error: 'content 必须是字符串' });
      }
      if (clientRequestId !== undefined && clientRequestId !== null
          && (typeof clientRequestId !== 'string' || !clientRequestId.trim())) {
        return res.status(400).json({ error: 'clientRequestId 必须是非空字符串' });
      }

      // 与页面口径一致：先去除首尾空白，再按可见完整字符计数
      const trimmed = content.trim();
      if (!trimmed) {
        return res.status(400).json({ error: '秘密内容不能为空' });
      }
      if (countGraphemes(trimmed) > maxContentLength) {
        return res.status(400).json({ error: `内容不能超过${maxContentLength}字` });
      }

      const secrets = storage.readSecrets();

      // 携带提交标识时按幂等处理：仅内容完全一致才算同一次重试
      if (clientRequestId) {
        const existing = secrets.find(s => s.clientRequestId === clientRequestId);
        if (existing) {
          if (existing.content === trimmed) {
            // 同一次提交的重试（如响应中断后重发），直接返回已保存记录，不重复写入
            return res.json({
              success: true,
              message: '你的秘密已被宽恕',
              secret: toPublicSecret(existing)
            });
          }
          // 同一标识携带不同内容：明确冲突，不拿旧记录冒充成功，也不改动存档
          return res.status(409).json({ error: '提交标识与内容不匹配，请重新提交' });
        }
      }

      const newSecret = {
        id: uuidv4(),
        content: trimmed,
        status: '已宽恕',
        createdAt: new Date().toISOString()
      };
      if (clientRequestId) {
        newSecret.clientRequestId = clientRequestId;
      }

      secrets.push(newSecret);
      storage.writeSecrets(secrets);

      res.json({
        success: true,
        message: '你的秘密已被宽恕',
        secret: toPublicSecret(newSecret)
      });
    } catch (error) {
      handleStorageError(res, error, '保存秘密');
    }
  });

  app.get('/api/secrets/random', (req, res) => {
    try {
      const secrets = storage.readSecrets();
      const forgivenSecrets = secrets.filter(s => s && s.status === '已宽恕');

      if (forgivenSecrets.length === 0) {
        return res.json({
          hasSecret: false,
          message: '还没有被宽恕的秘密，成为第一个分享的人吧'
        });
      }

      const excludeId = typeof req.query.exclude === 'string' ? req.query.exclude : null;

      // 区分三种情况：未传标识（首次加载）、标识有效（排除当前）、标识不存在（明确告知前端，不伪装成正常随机）
      if (excludeId && !forgivenSecrets.some(s => s.id === excludeId)) {
        return res.json({
          hasSecret: false,
          invalidExclude: true,
          message: '当前秘密已失效，请重新加载'
        });
      }

      const candidates = excludeId
        ? forgivenSecrets.filter(s => s.id !== excludeId)
        : forgivenSecrets;

      // 仅剩当前这一条时保留其内容，并明确告知暂无其它秘密
      if (candidates.length === 0) {
        const only = forgivenSecrets[0];
        return res.json({
          hasSecret: true,
          noOther: true,
          message: '暂无其它秘密',
          secret: {
            id: only.id,
            content: only.content,
            status: only.status
          }
        });
      }

      const randomSecret = candidates[Math.floor(Math.random() * candidates.length)];

      res.json({
        hasSecret: true,
        secret: {
          id: randomSecret.id,
          content: randomSecret.content,
          status: randomSecret.status
        }
      });
    } catch (error) {
      handleStorageError(res, error, '获取随机秘密');
    }
  });

  app.get('/api/health', (req, res) => {
    // 只读地检查数据文件，损坏时返回非 2xx，不做任何修复性写入
    try {
      storage.readSecrets();
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    } catch (error) {
      res.status(503).json({
        status: 'error',
        message: '数据存储异常',
        timestamp: new Date().toISOString()
      });
    }
  });

  return app;
}

module.exports = { createApp, maxContentLength };

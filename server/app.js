const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const { DataCorruptionError } = require('./store');
const { countGraphemes } = require('./grapheme');

const maxContentLength = 500;

function createApp({ store }) {
  const app = express();

  // 仅允许无 Origin（同源/服务端代理）与本机回环来源的跨域访问
  app.use(cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      try {
        const { hostname } = new URL(origin);
        if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
          return cb(null, true);
        }
      } catch (_) {
        // 畸形 Origin 直接拒绝
      }
      return cb(null, false);
    }
  }));

  app.use(express.json());

  // 处理畸形 JSON：express.json 解析失败会抛出 entity.parse.failed
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: '请求体不是合法的 JSON' });
    }
    next(err);
  });

  function handleStoreError(err, res) {
    if (err instanceof DataCorruptionError) {
      return res.status(500).json({ error: err.message });
    }
    throw err;
  }

  app.post('/api/secrets', (req, res) => {
    const body = req.body;

    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: '请求体格式错误' });
    }

    const { content, submissionId } = body;

    if (typeof content !== 'string') {
      return res.status(400).json({ error: '秘密内容必须是字符串' });
    }

    // submissionId 可选，但如果提供必须是非空字符串
    const hasSubmissionId = submissionId !== undefined && submissionId !== null;
    if (hasSubmissionId && (typeof submissionId !== 'string' || submissionId.length === 0)) {
      return res.status(400).json({ error: '提交标识格式错误' });
    }

    // 统一按去除首尾空白后的完整字符（grapheme cluster）计数
    const trimmed = content.trim();

    if (trimmed.length === 0) {
      return res.status(400).json({ error: '秘密内容不能为空' });
    }

    const charCount = countGraphemes(trimmed);

    if (charCount > maxContentLength) {
      return res.status(400).json({
        error: `内容不能超过${maxContentLength}字（当前${charCount}字）`
      });
    }

    let secrets;
    try {
      secrets = store.readSecrets();
    } catch (err) {
      return handleStoreError(err, res);
    }

    // 幂等：相同 submissionId 携带相同内容视为重试，返回已有记录，不重复写入
    if (hasSubmissionId) {
      const existing = secrets.find(s => s.submissionId === submissionId);
      if (existing) {
        if (existing.content === trimmed) {
          return res.json({
            success: true,
            message: '你的秘密已被宽恕',
            secret: {
              id: existing.id,
              content: existing.content,
              status: existing.status
            }
          });
        }
        // 相同提交标识携带不同内容：冲突，不改动存档
        return res.status(409).json({
          error: '提交标识与已有内容冲突，请重新提交'
        });
      }
    }

    const newSecret = {
      id: uuidv4(),
      content: trimmed,
      status: '已宽恕',
      createdAt: new Date().toISOString()
    };
    if (hasSubmissionId) {
      newSecret.submissionId = submissionId;
    }

    secrets.push(newSecret);

    try {
      store.writeSecrets(secrets);
    } catch (err) {
      // 写入失败时不改动存档：内存中的 secrets 被丢弃，磁盘文件保持不变
      return res.status(500).json({ error: '保存失败，请稍后重试' });
    }

    res.json({
      success: true,
      message: '你的秘密已被宽恕',
      secret: {
        id: newSecret.id,
        content: newSecret.content,
        status: newSecret.status
      }
    });
  });

  app.get('/api/secrets/random', (req, res) => {
    let secrets;
    try {
      secrets = store.readSecrets();
    } catch (err) {
      return handleStoreError(err, res);
    }

    const forgiven = secrets.filter(
      s => s && s.status === '已宽恕' && typeof s.content === 'string'
    );

    if (forgiven.length === 0) {
      return res.json({
        hasSecret: false,
        message: '还没有被宽恕的秘密，成为第一个分享的人吧'
      });
    }

    const excludeId = typeof req.query.exclude === 'string' ? req.query.exclude : '';

    if (!excludeId) {
      const pick = forgiven[Math.floor(Math.random() * forgiven.length)];
      return res.json({
        hasSecret: true,
        swapped: true,
        secret: {
          id: pick.id,
          content: pick.content,
          status: pick.status
        }
      });
    }

    const current = forgiven.find(s => s.id === excludeId);

    if (!current) {
      // 当前标识已失效：返回一条可用秘密，但用 invalidId 明确告知调用方这不是有效切换
      const pick = forgiven[Math.floor(Math.random() * forgiven.length)];
      return res.json({
        hasSecret: true,
        swapped: false,
        invalidId: true,
        message: '当前秘密标识已失效，已为你重新选取',
        secret: {
          id: pick.id,
          content: pick.content,
          status: pick.status
        }
      });
    }

    const others = forgiven.filter(s => s.id !== excludeId);

    if (others.length === 0) {
      // 仅有一条可用秘密：保留当前内容并提示
      return res.json({
        hasSecret: true,
        swapped: false,
        message: '暂无其它秘密',
        secret: {
          id: current.id,
          content: current.content,
          status: current.status
        }
      });
    }

    // 至少两条可用：排除当前秘密
    const pick = others[Math.floor(Math.random() * others.length)];
    return res.json({
      hasSecret: true,
      swapped: true,
      secret: {
        id: pick.id,
        content: pick.content,
        status: pick.status
      }
    });
  });

  app.get('/api/health', (req, res) => {
    const info = store.inspect();
    if (info.ok) {
      return res.json({ status: 'ok', timestamp: new Date().toISOString() });
    }
    return res.status(500).json({
      status: 'error',
      error: info.reason,
      timestamp: new Date().toISOString()
    });
  });

  // 兜底：所有未预期错误返回 JSON，不泄露堆栈或本地路径
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(500).json({ error: '服务器内部错误' });
  });

  return app;
}

module.exports = { createApp };

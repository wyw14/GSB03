const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { createStore } = require('./store');
const { countGraphemes } = require('./grapheme');

const maxContentLength = 500;

function createApp(options) {
  const opts = options || {};
  const dataFile = opts.dataFile;
  const store = opts.store || createStore(dataFile);

  const app = express();

  app.disable('x-powered-by');

  // 只允许本机来源（带 Origin 时）与无 Origin 请求（如 curl、Vite 代理、同源）。
  function isAllowedOrigin(origin) {
    if (!origin) return true;
    let url;
    try {
      url = new URL(origin);
    } catch (e) {
      return false;
    }
    const host = url.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      return true;
    }
    // IPv6 回环地址 [::1]
    if (host === '[::1]' || host === '::1') {
      return true;
    }
    return false;
  }

  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (!isAllowedOrigin(origin)) {
      return res.status(403).json({ error: '不允许的来源' });
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // 限制请求体大小，避免异常大的 JSON 导致解析/写入问题。
  app.use(express.json({ limit: '1mb' }));

  function storeErrorResponse(err, res, notFoundMessage) {
    if (err.code === 'STORE_CORRUPT' || err.code === 'STORE_INVALID') {
      return res.status(503).json({ error: '数据文件损坏，请联系管理员恢复' });
    }
    if (err.code === 'STORE_READ_FAILED') {
      return res.status(503).json({ error: '无法读取数据文件' });
    }
    if (err.code === 'STORE_WRITE_FAILED') {
      return res.status(503).json({ error: '保存数据失败，原数据未被修改' });
    }
    if (notFoundMessage) {
      return res.status(500).json({ error: notFoundMessage });
    }
    return res.status(500).json({ error: '服务器内部错误' });
  }

  // 去除内部字段（如 requestId），构造对外返回的秘密对象。
  function toPublicSecret(record) {
    return {
      id: record.id,
      content: record.content,
      status: record.status,
      createdAt: record.createdAt
    };
  }

  app.post('/api/secrets', (req, res) => {
    const body = req.body;

    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: '请求体必须是JSON对象' });
    }

    if (!Object.prototype.hasOwnProperty.call(body, 'content')) {
      return res.status(400).json({ error: '缺少字段：content' });
    }

    const raw = body.content;

    if (typeof raw !== 'string') {
      return res.status(400).json({ error: 'content必须是字符串' });
    }

    const content = raw.trim();

    if (content.length === 0) {
      return res.status(400).json({ error: '秘密内容不能为空' });
    }

    // 按用户实际看到的完整字符（grapheme cluster）计数，与前端一致。
    const contentLength = countGraphemes(content);

    if (contentLength > maxContentLength) {
      return res.status(400).json({
        error: `秘密内容不能超过${maxContentLength}字（当前${contentLength}字）`
      });
    }

    // requestId 是可选的客户端幂等标识；类型必须是字符串。
    const hasRequestId = Object.prototype.hasOwnProperty.call(body, 'requestId');
    if (hasRequestId && typeof body.requestId !== 'string') {
      return res.status(400).json({ error: 'requestId必须是字符串' });
    }
    const requestId = hasRequestId ? body.requestId.trim() : '';

    // 必须先读取并校验存档：存档损坏时直接返回存储异常，
    // 不能绕过存档检查从内存返回旧的成功结果。
    let secrets;
    try {
      secrets = store.readSecrets();
    } catch (err) {
      return storeErrorResponse(err, res);
    }

    // 幂等去重以存档为唯一事实来源，确保服务重启后仍然有效：
    // 同一 requestId 内容一致返回已保存记录（不新增），内容不一致返回 409 且不改存档。
    if (requestId) {
      const existing = secrets.find(s => s.requestId === requestId);
      if (existing) {
        if (existing.content === content) {
          return res.json({
            success: true,
            message: '你的秘密已被宽恕',
            // requestId 是内部去重字段，不能出现在对外成功响应中。
            secret: toPublicSecret(existing)
          });
        }
        return res.status(409).json({
          error: '该提交标识已用于不同内容，请使用新的提交标识重新提交'
        });
      }
    }

    const newSecret = {
      id: uuidv4(),
      content,
      status: '已宽恕',
      createdAt: new Date().toISOString()
    };
    // 内部去重标识随记录持久化，但不对外暴露。
    if (requestId) {
      newSecret.requestId = requestId;
    }

    secrets.push(newSecret);

    try {
      store.writeSecrets(secrets);
    } catch (err) {
      return storeErrorResponse(err, res);
    }

    return res.json({
      success: true,
      message: '你的秘密已被宽恕',
      secret: toPublicSecret(newSecret)
    });
  });

  app.get('/api/secrets/random', (req, res) => {
    let secrets;
    try {
      secrets = store.readSecrets();
    } catch (err) {
      return storeErrorResponse(err, res);
    }

    const forgivenSecrets = secrets.filter(s => s && s.status === '已宽恕');

    if (forgivenSecrets.length === 0) {
      return res.json({
        hasSecret: false,
        message: '还没有被宽恕的秘密，成为第一个分享的人吧'
      });
    }

    const excludeId = typeof req.query.exclude === 'string' ? req.query.exclude.trim() : '';
    // 标识当前 exclude 是否在已宽恕秘密中存在；不存在说明前端持有的是已失效的旧标识。
    const excludeExists = !!excludeId && forgivenSecrets.some(s => s.id === excludeId);
    const candidates = excludeId
      ? forgivenSecrets.filter(s => s.id !== excludeId)
      : forgivenSecrets;

    if (candidates.length === 0) {
      if (excludeExists) {
        // 仅有一条可用秘密（即 exclude 本身），保留当前内容并提示暂无其它秘密。
        return res.json({
          hasSecret: true,
          secret: {
            id: forgivenSecrets[0].id,
            content: forgivenSecrets[0].content,
            status: forgivenSecrets[0].status
          },
          message: '暂无其它秘密'
        });
      }
      // exclude 已不存在且库中有秘密：随机返回一条，并明确告知原秘密已失效。
      const randomIndex = Math.floor(Math.random() * forgivenSecrets.length);
      const fallbackSecret = forgivenSecrets[randomIndex];
      return res.json({
        hasSecret: true,
        secret: {
          id: fallbackSecret.id,
          content: fallbackSecret.content,
          status: fallbackSecret.status
        },
        excludedMissing: true,
        message: '原来的秘密已不存在，已为你重新加载一条'
      });
    }

    const randomIndex = Math.floor(Math.random() * candidates.length);
    const randomSecret = candidates[randomIndex];

    return res.json({
      hasSecret: true,
      secret: {
        id: randomSecret.id,
        content: randomSecret.content,
        status: randomSecret.status
      },
      // exclude 已失效（不在已宽恕秘密中）时告知前端，便于提示原秘密已不存在。
      ...(excludeId && !excludeExists
        ? { excludedMissing: true, message: '原来的秘密已不存在，已为你重新加载一条' }
        : {})
    });
  });

  app.get('/api/health', (req, res) => {
    try {
      store.readSecrets();
      return res.json({ status: 'ok', timestamp: new Date().toISOString() });
    } catch (err) {
      // 只返回状态，不回传 err.message（可能含本地路径或内部细节）。
      return res.status(503).json({
        status: 'error',
        error: '数据存储异常',
        timestamp: new Date().toISOString()
      });
    }
  });

  // 处理 JSON 解析错误（畸形 JSON / 请求体过大），返回可解析的 JSON 错误。
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: '请求体不是有效的JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求体过大' });
    }
    return res.status(500).json({ error: '服务器内部错误' });
  });

  return { app, store };
}

module.exports = { createApp, maxContentLength };

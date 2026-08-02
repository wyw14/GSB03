const fs = require('fs');
const path = require('path');

// 一条合法记录必须具备的字段；可选字段（如幂等标识）不在此列，保持向后兼容。
const requiredRecordFields = ['id', 'content', 'status', 'createdAt'];

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isValidRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return false;
  }
  for (const field of requiredRecordFields) {
    if (!isNonEmptyString(record[field])) {
      return false;
    }
  }
  // 可选的内部幂等标识：若存在必须是非空字符串，类型不正确同样视为存档损坏。
  if (Object.prototype.hasOwnProperty.call(record, 'requestId') &&
      !isNonEmptyString(record.requestId)) {
    return false;
  }
  return true;
}

function createStore(dataFile) {
  if (!dataFile || typeof dataFile !== 'string') {
    throw new Error('createStore 需要一个数据文件路径');
  }

  const dataDir = path.dirname(dataFile);

  function ensureDir() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  }

  // 数据文件缺失时初始化为空数组；已存在时不触碰其字节内容。
  function ensureFile() {
    ensureDir();
    if (!fs.existsSync(dataFile)) {
      atomicWriteArray([]);
    }
  }

  function readSecrets() {
    let raw;
    try {
      raw = fs.readFileSync(dataFile, 'utf8');
    } catch (e) {
      const err = new Error('无法读取数据文件');
      err.code = 'STORE_READ_FAILED';
      throw err;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      const err = new Error('数据文件已损坏，无法解析为JSON');
      err.code = 'STORE_CORRUPT';
      throw err;
    }

    if (!Array.isArray(parsed)) {
      const err = new Error('数据文件根节点不是数组');
      err.code = 'STORE_INVALID';
      throw err;
    }

    // 根节点是数组还不够：任何一条记录缺少必需字段或字段类型不正确，
    // 都视为存档损坏，避免业务接口继续读取或改写这份异常文件。
    for (let i = 0; i < parsed.length; i++) {
      if (!isValidRecord(parsed[i])) {
        const err = new Error('数据文件包含无效记录');
        err.code = 'STORE_CORRUPT';
        throw err;
      }
    }

    return parsed;
  }

  // Windows 下 rename 偶发因杀毒软件占用返回 EPERM/EACCES，做短暂重试。
  function renameWithRetry(src, dest, attempts) {
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        fs.renameSync(src, dest);
        return;
      } catch (e) {
        lastErr = e;
        if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') {
          throw e;
        }
        // 短暂同步等待，避免忙等
        const sleepMs = 40 * (i + 1);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
      }
    }
    throw lastErr;
  }

  // 先写同目录临时文件并落盘，再原子替换目标文件。
  // 任何步骤失败都清理临时文件，保证原文件字节不变。
  function atomicWriteArray(secrets) {
    if (!Array.isArray(secrets)) {
      const err = new Error('写入数据必须是数组');
      err.code = 'STORE_INVALID';
      throw err;
    }

    // 写入前也校验每条记录，防止把异常数据落盘。
    for (let i = 0; i < secrets.length; i++) {
      if (!isValidRecord(secrets[i])) {
        const err = new Error('写入数据包含无效记录');
        err.code = 'STORE_INVALID';
        throw err;
      }
    }

    ensureDir();

    const tmpName = `.secrets.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    const tmpFile = path.join(dataDir, tmpName);

    let fd;
    try {
      fd = fs.openSync(tmpFile, 'w');
      fs.writeFileSync(fd, JSON.stringify(secrets, null, 2));
      fs.fsyncSync(fd);
    } catch (e) {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch (_) { /* ignore */ }
      }
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) { /* ignore */ }
      const err = new Error('写入临时文件失败');
      err.code = 'STORE_WRITE_FAILED';
      throw err;
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch (_) { /* ignore */ }
      }
    }

    try {
      renameWithRetry(tmpFile, dataFile, 5);
    } catch (e) {
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) { /* ignore */ }
      const err = new Error('替换数据文件失败');
      err.code = 'STORE_WRITE_FAILED';
      throw err;
    }

    // 替换成功后临时文件已不存在；尽力同步目录元数据（不支持时忽略）。
    try {
      const dirFd = fs.openSync(dataDir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch (_) {
      /* 某些平台不支持目录 fsync，忽略 */
    }
  }

  ensureFile();

  return {
    readSecrets,
    writeSecrets: atomicWriteArray,
    getDataFile: () => dataFile
  };
}

module.exports = { createStore };

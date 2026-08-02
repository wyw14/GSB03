const fs = require('fs');
const path = require('path');

class DataCorruptionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DataCorruptionError';
  }
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

function isValidSecret(s) {
  return s !== null && typeof s === 'object' && !Array.isArray(s)
    && isNonEmptyString(s.id)
    && isNonEmptyString(s.content)
    && isNonEmptyString(s.status)
    && isNonEmptyString(s.createdAt);
}

function findInvalidSecret(parsed) {
  if (!Array.isArray(parsed)) return '数据文件根节点不是数组';
  for (let i = 0; i < parsed.length; i++) {
    if (!isValidSecret(parsed[i])) {
      return `第 ${i + 1} 条记录字段缺失或类型不正确`;
    }
  }
  return null;
}

function createStore(dataFile) {
  const dir = path.dirname(dataFile);
  const tmpFile = dataFile + '.tmp';

  function ensureDir() {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  function inspect() {
    if (!fs.existsSync(dataFile)) {
      return { missing: true, ok: true };
    }
    let raw;
    try {
      raw = fs.readFileSync(dataFile, 'utf8');
    } catch (e) {
      return { ok: false, corrupted: true, reason: '数据文件无法读取' };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { ok: false, corrupted: true, reason: '数据文件已损坏' };
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, corrupted: true, reason: '数据文件根节点不是数组' };
    }
    const recordError = findInvalidSecret(parsed);
    if (recordError) {
      return { ok: false, corrupted: true, reason: recordError };
    }
    return { ok: true };
  }

  function readSecrets() {
    if (!fs.existsSync(dataFile)) {
      ensureDir();
      atomicWrite([]);
      return [];
    }
    const raw = fs.readFileSync(dataFile, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new DataCorruptionError('数据文件已损坏');
    }
    if (!Array.isArray(parsed)) {
      throw new DataCorruptionError('数据文件根节点不是数组');
    }
    const recordError = findInvalidSecret(parsed);
    if (recordError) {
      throw new DataCorruptionError(recordError);
    }
    return parsed;
  }

  function atomicWrite(secrets) {
    ensureDir();
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(secrets, null, 2));
      fs.renameSync(tmpFile, dataFile);
    } catch (e) {
      try {
        fs.unlinkSync(tmpFile);
      } catch (_) {
        // 临时文件清理失败不影响原始文件
      }
      throw e;
    }
  }

  function writeSecrets(secrets) {
    if (!Array.isArray(secrets)) {
      throw new DataCorruptionError('写入数据必须是数组');
    }
    atomicWrite(secrets);
  }

  return { readSecrets, writeSecrets, inspect, DataCorruptionError };
}

module.exports = { createStore, DataCorruptionError };

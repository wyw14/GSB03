const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// 内容长度上限：按去除首尾空白后的实际保存内容计数。
const maxContentLength = 500;

// 按用户实际看到的完整字符（字素簇）计数：Intl.Segmenter 会把带肤色的表情、
// 旗帜、家庭组合等由多个码点组成的表情当作一个字符，避免因内部编码被重复计算。
// 属于运行时内置能力，无需第三方依赖。
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function countGraphemes(str) {
  let count = 0;
  for (const _segment of graphemeSegmenter.segment(str)) {
    count++;
  }
  return count;
}

// 数据文件损坏或根节点非数组时抛出的专用错误，供上层区分处理。
class DataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DataError';
    this.code = 'DATA_CORRUPT';
  }
}

// 合法成功记录必须具备的字段与类型；缺字段或类型不符即视为存档损坏。
// submissionId 为可选字段，存在时必须是字符串，以兼容历史记录与本轮已用标识。
function isValidRecord(record) {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return false;
  }
  const hasField = (value) => typeof value === 'string' && value.length > 0;
  if (!hasField(record.id)) return false;
  if (!hasField(record.content)) return false;
  if (!hasField(record.status)) return false;
  if (!hasField(record.createdAt)) return false;
  if ('submissionId' in record && typeof record.submissionId !== 'string') return false;
  return true;
}

// 数据存取职责独立成模块，文件路径可注入，
// 使测试能够使用临时文件而绝不触碰正式的 secrets.json。
function createStore(filePath) {
  function ensureFile() {
    // 仅在文件缺失时初始化为空数组；已存在的文件即使损坏也不覆盖。
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(filePath)) {
      writeSecrets([]);
    }
  }

  function readSecrets() {
    // 只读：文件缺失视为空库；损坏或根节点非数组时抛出 DataError，绝不静默清空。
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new DataError('数据文件损坏');
    }
    if (!Array.isArray(parsed)) {
      throw new DataError('数据根节点不是数组');
    }
    // 根节点是数组但存在字段缺失或类型错误的记录时，同样视为存档损坏。
    if (!parsed.every(isValidRecord)) {
      throw new DataError('数据记录格式不正确');
    }
    return parsed;
  }

  function writeSecrets(secrets) {
    // 先在同目录完整写入临时文件再原子替换：
    // 写入或替换失败时原文件字节保持不变，并清理临时文件。
    const dir = path.dirname(filePath);
    const tmpFile = path.join(dir, `.secrets.${process.pid}.${Date.now()}.tmp`);
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(secrets, null, 2));
      fs.renameSync(tmpFile, filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch (cleanupErr) {
        // 清理临时文件失败不应掩盖原始写入错误。
      }
      throw err;
    }
  }

  // 幂等保存：content 已由上层去除首尾空白。
  // - 未带 submissionId：始终新增一条记录（保持历史行为）。
  // - 带 submissionId 且已存在：内容完全一致视为同一次重试，返回既有记录，不重复写入；
  //   内容不同则判定为冲突，不写入、不改动存档，由上层返回 4xx。
  // 读取在写入之前完成；读取失败会抛出 DataError，此时不会发生任何写入。
  function addSecret(content, submissionId = null) {
    const secrets = readSecrets();

    if (submissionId) {
      const existing = secrets.find(s => s.submissionId === submissionId);
      if (existing) {
        if (existing.content === content) {
          return { outcome: 'duplicate', secret: existing };
        }
        return { outcome: 'conflict', secret: null };
      }
    }

    const newSecret = {
      id: uuidv4(),
      content,
      status: '已宽恕',
      createdAt: new Date().toISOString()
    };
    if (submissionId) {
      newSecret.submissionId = submissionId;
    }
    secrets.push(newSecret);
    writeSecrets(secrets);
    return { outcome: 'created', secret: newSecret };
  }

  return { ensureFile, readSecrets, writeSecrets, addSecret };
}

module.exports = { createStore, DataError, maxContentLength, countGraphemes };

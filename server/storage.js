const fs = require('fs');
const path = require('path');

class StorageError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

// 成功记录必需的字段及类型，缺一或类型错误即视为存档损坏
function isValidSecretRecord(record) {
  return !!record
    && typeof record === 'object'
    && !Array.isArray(record)
    && typeof record.id === 'string'
    && typeof record.content === 'string'
    && typeof record.status === 'string'
    && typeof record.createdAt === 'string';
}

// 数据存取职责独立，测试可注入临时数据文件
function createStorage(filePath) {
  const dataDir = path.dirname(filePath);

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify([]));
  }

  function readSecrets() {
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      throw new StorageError('数据文件读取失败', 'READ_FAILED');
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      // 文件已损坏时只抛错，绝不静默清空或覆盖历史数据
      throw new StorageError('数据文件已损坏', 'CORRUPTED');
    }
    if (!Array.isArray(parsed)) {
      throw new StorageError('数据文件根节点不是数组', 'CORRUPTED');
    }
    if (!parsed.every(isValidSecretRecord)) {
      throw new StorageError('数据文件中存在缺字段或类型错误的记录', 'CORRUPTED');
    }
    return parsed;
  }

  function writeSecrets(secrets) {
    // 先在同目录完整写入临时文件再原子替换，避免写入中断破坏全部历史数据
    const tempFile = path.join(
      dataDir,
      `.secrets.${process.pid}.${Date.now()}.tmp`
    );
    try {
      fs.writeFileSync(tempFile, JSON.stringify(secrets, null, 2));
      fs.renameSync(tempFile, filePath);
    } catch (err) {
      // 写入或替换失败时原文件字节不变，仅清理临时文件
      try {
        if (fs.existsSync(tempFile)) {
          fs.unlinkSync(tempFile);
        }
      } catch (_) {
        // 清理失败不影响错误上报
      }
      throw new StorageError('数据写入失败', 'WRITE_FAILED');
    }
  }

  return { readSecrets, writeSecrets, StorageError };
}

module.exports = { createStorage, StorageError };

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore, DataError, countGraphemes } = require('../store');

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-test-'));
  return path.join(dir, 'secrets.json');
}

test('ensureFile 在缺失时创建空数组', () => {
  const file = tmpFile();
  const store = createStore(file);
  store.ensureFile();
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), []);
});

test('ensureFile 不覆盖已有文件', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([{ id: '1' }]));
  const store = createStore(file);
  store.ensureFile();
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
});

test('损坏文件 readSecrets 抛 DataError', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'not json');
  const store = createStore(file);
  assert.throws(() => store.readSecrets(), DataError);
});

test('根节点非数组 readSecrets 抛 DataError', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{}');
  const store = createStore(file);
  assert.throws(() => store.readSecrets(), DataError);
});

test('writeSecrets 是原子替换，写入后无临时文件残留', () => {
  const file = tmpFile();
  const store = createStore(file);
  store.writeSecrets([{ id: 'a' }]);
  const dir = path.dirname(file);
  const leftover = fs.readdirSync(dir).filter(f => f.includes('.tmp'));
  assert.strictEqual(leftover.length, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8'))[0].id, 'a');
});

test('addSecret 追加并保留历史', () => {
  const file = tmpFile();
  const store = createStore(file);
  store.ensureFile();
  store.addSecret('第一条');
  store.addSecret('第二条');
  const all = store.readSecrets();
  assert.strictEqual(all.length, 2);
  assert.strictEqual(all[0].status, '已宽恕');
});

test('记录缺少必需字段视为损坏，readSecrets 抛 DataError', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([{ id: '1', content: '正文', status: '已宽恕' }])); // 缺 createdAt
  const store = createStore(file);
  assert.throws(() => store.readSecrets(), DataError);
});

test('记录字段类型错误视为损坏，readSecrets 抛 DataError', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([{ id: 1, content: '正文', status: '已宽恕', createdAt: 't' }])); // id 非字符串
  const store = createStore(file);
  assert.throws(() => store.readSecrets(), DataError);
});

test('合法记录（含可选 submissionId）可正常读取', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify([
    { id: '1', content: '甲', status: '已宽恕', createdAt: 't' },
    { id: '2', content: '乙', status: '已宽恕', createdAt: 't', submissionId: 'sub-1' }
  ]));
  const store = createStore(file);
  assert.strictEqual(store.readSecrets().length, 2);
});

test('相同 submissionId + 相同内容为重试，只保留一条', () => {
  const file = tmpFile();
  const store = createStore(file);
  store.ensureFile();
  const r1 = store.addSecret('内容A', 'sub-x');
  const r2 = store.addSecret('内容A', 'sub-x');
  assert.strictEqual(r1.outcome, 'created');
  assert.strictEqual(r2.outcome, 'duplicate');
  assert.strictEqual(r2.secret.id, r1.secret.id);
  assert.strictEqual(store.readSecrets().length, 1);
});

test('相同 submissionId + 不同内容为冲突，不写入', () => {
  const file = tmpFile();
  const store = createStore(file);
  store.ensureFile();
  store.addSecret('内容A', 'sub-x');
  const before = fs.readFileSync(file, 'utf8');
  const conflict = store.addSecret('内容B', 'sub-x');
  assert.strictEqual(conflict.outcome, 'conflict');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('countGraphemes 按完整字符计数', () => {
  assert.strictEqual(countGraphemes('abc'), 3);
  assert.strictEqual(countGraphemes('生僻字𠀀'), 4); // 含代理对汉字
  assert.strictEqual(countGraphemes('👍🏽'), 1); // 带肤色表情
  assert.strictEqual(countGraphemes('🇨🇳'), 1); // 旗帜
  assert.strictEqual(countGraphemes('👨‍👩‍👧‍👦'), 1); // 家庭组合
});

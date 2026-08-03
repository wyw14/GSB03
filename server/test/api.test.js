const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../app');

// 每个测试使用独立的临时数据文件与端口，绝不触碰正式 secrets.json。
function tmpDataFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'confess-test-'));
  return path.join(dir, 'secrets.json');
}

// 在端口 0 上启动，由系统分配空闲端口，返回 base URL 与关闭函数。
function startServer(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

async function withServer(dataFile, fn) {
  const app = createApp({ dataFile });
  const { base, close } = await startServer(app);
  try {
    await fn(base);
  } finally {
    await close();
  }
}

function post(base, body, raw) {
  return fetch(`${base}/api/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(body)
  });
}

test('缺失文件初始化为空数组，random 返回 hasSecret:false', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await fetch(`${base}/api/secrets/random`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.hasSecret, false);
  });
});

test('500 字允许，501 字拒绝（按 trim 后计数）', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const ok = await post(base, { content: '字'.repeat(500) });
    assert.strictEqual(ok.status, 200);
    const okData = await ok.json();
    assert.strictEqual(okData.success, true);

    const tooLong = await post(base, { content: '字'.repeat(501) });
    assert.strictEqual(tooLong.status, 400);
    const errData = await tooLong.json();
    assert.ok(errData.error);
  });
});

test('首尾空白后按实际内容计数：包裹空白的 500 字通过', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await post(base, { content: '  ' + '字'.repeat(500) + '  ' });
    assert.strictEqual(res.status, 200);
  });
});

test('按完整字符计数：500 个表情/生僻字允许，501 个拒绝', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const emoji = '👨‍👩‍👧‍👦'; // 家庭组合表情，内部由多码点组成
    const ok = await post(base, { content: emoji.repeat(500) });
    assert.strictEqual(ok.status, 200);

    const tooLong = await post(base, { content: emoji.repeat(501) });
    assert.strictEqual(tooLong.status, 400);
  });
});

test('相同 submissionId 相同内容重试：只保留一条，返回同一记录', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const r1 = await (await post(base, { content: '内容A', submissionId: 'sub-1' })).json();
    const r2 = await (await post(base, { content: '内容A', submissionId: 'sub-1' })).json();
    assert.strictEqual(r1.secret.id, r2.secret.id);
    assert.strictEqual(JSON.parse(fs.readFileSync(dataFile, 'utf8')).length, 1);
  });
});

test('相同 submissionId 不同内容：返回 409 冲突，不改动存档', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '内容A', submissionId: 'sub-1' });
    const before = fs.readFileSync(dataFile, 'utf8');
    const res = await post(base, { content: '内容B', submissionId: 'sub-1' });
    assert.strictEqual(res.status, 409);
    const data = await res.json();
    assert.ok(data.error);
    assert.strictEqual(fs.readFileSync(dataFile, 'utf8'), before);
  });
});

test('新的 submissionId 携带新内容：正常保存本次内容', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '内容A', submissionId: 'sub-1' });
    const res = await (await post(base, { content: '内容B', submissionId: 'sub-2' })).json();
    assert.strictEqual(res.secret.content, '内容B');
    assert.strictEqual(JSON.parse(fs.readFileSync(dataFile, 'utf8')).length, 2);
  });
});

test('成功响应不暴露内部 submissionId，仅保留公开字段', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const data = await (await post(base, { content: '内容A', submissionId: 'sub-1' })).json();
    assert.strictEqual(data.success, true);
    assert.ok(!('submissionId' in data.secret));
    assert.deepStrictEqual(
      Object.keys(data.secret).sort(),
      ['content', 'createdAt', 'id', 'status']
    );
    // 但记录本身仍持久化 submissionId，供后续判重。
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'))[0];
    assert.strictEqual(stored.submissionId, 'sub-1');
  });
});

test('submissionId 类型错误返回 4xx', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await post(base, { content: '内容A', submissionId: 123 });
    assert.strictEqual(res.status, 400);
  });
});

test('纯空白拒绝', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await post(base, { content: '   \n\t ' });
    assert.strictEqual(res.status, 400);
  });
});

test('非法类型（缺失/null/布尔/数字/数组/对象）均返回 4xx 且可解析 JSON', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const cases = [
      {},
      { content: null },
      { content: true },
      { content: 123 },
      { content: [1, 2] },
      { content: { a: 1 } }
    ];
    for (const body of cases) {
      const res = await post(base, body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
      const data = await res.json();
      assert.ok(data.error);
      assert.ok(!/at .*\d+:\d+/.test(data.error)); // 不含堆栈
    }
  });
});

test('畸形 JSON 返回 4xx JSON 错误，不泄露堆栈', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await post(base, null, '{ bad json');
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.ok(data.error);
  });
});

test('失败请求不改动存档', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '第一条秘密' });
    const before = fs.readFileSync(dataFile, 'utf8');
    await post(base, { content: 123 }); // 会失败
    const after = fs.readFileSync(dataFile, 'utf8');
    assert.strictEqual(before, after);
  });
});

test('单次成功只新增一条记录', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '唯一记录' });
    const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.strictEqual(saved.length, 1);
  });
});

test('多条时 exclude 排除当前秘密', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const r1 = await (await post(base, { content: 'A' })).json();
    await post(base, { content: 'B' });
    const first = r1.secret.id;
    // 多次请求排除 first，都不应返回 first
    for (let i = 0; i < 10; i++) {
      const res = await (await fetch(`${base}/api/secrets/random?exclude=${first}`)).json();
      assert.notStrictEqual(res.secret.id, first);
    }
  });
});

test('仅一条时 exclude 仍返回该条', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const r1 = await (await post(base, { content: '独苗' })).json();
    const id = r1.secret.id;
    const res = await (await fetch(`${base}/api/secrets/random?exclude=${id}`)).json();
    assert.strictEqual(res.secret.id, id);
  });
});

test('exclude 传入不存在的标识时 excludeStale 为 true', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '仅有的秘密' });
    const res = await (await fetch(`${base}/api/secrets/random?exclude=not-a-real-id`)).json();
    assert.strictEqual(res.hasSecret, true);
    assert.strictEqual(res.excludeStale, true);
  });
});

test('exclude 传入存在的标识时 excludeStale 为 false', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const r1 = await (await post(base, { content: 'A' })).json();
    await post(base, { content: 'B' });
    const res = await (await fetch(`${base}/api/secrets/random?exclude=${r1.secret.id}`)).json();
    assert.strictEqual(res.excludeStale, false);
  });
});

test('不传 exclude 时不含 excludeStale 标记（保持兼容）', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    await post(base, { content: '普通请求' });
    const res = await (await fetch(`${base}/api/secrets/random`)).json();
    assert.strictEqual(res.excludeStale, false);
  });
});

test('损坏文件不被静默清空，接口返回 4xx/5xx，health 非 2xx', async () => {
  const dataFile = tmpDataFile();
  fs.writeFileSync(dataFile, '{ not an array');
  // createApp 的 ensureFile 不应覆盖已存在的损坏文件
  await withServer(dataFile, async (base) => {
    const raw = fs.readFileSync(dataFile, 'utf8');
    assert.strictEqual(raw, '{ not an array'); // 字节未变

    const health = await fetch(`${base}/api/health`);
    assert.notStrictEqual(health.status, 200);

    const rnd = await fetch(`${base}/api/secrets/random`);
    assert.ok(rnd.status >= 400);
    const data = await rnd.json();
    assert.ok(data.error);
  });
});

test('根节点非数组（对象）也不被覆盖', async () => {
  const dataFile = tmpDataFile();
  fs.writeFileSync(dataFile, '{"a":1}');
  await withServer(dataFile, async (base) => {
    const res = await post(base, { content: 'x' });
    assert.ok(res.status >= 400);
    const raw = fs.readFileSync(dataFile, 'utf8');
    assert.strictEqual(raw, '{"a":1}');
  });
});

test('数组含字段缺失/类型错误的记录视为损坏：health 非2xx，接口报错，文件不变', async () => {
  const dataFile = tmpDataFile();
  // 根节点是数组，但一条记录缺 createdAt。
  const broken = JSON.stringify([{ id: '1', content: '正文', status: '已宽恕' }]);
  fs.writeFileSync(dataFile, broken);
  await withServer(dataFile, async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.notStrictEqual(health.status, 200);

    const rnd = await fetch(`${base}/api/secrets/random`);
    assert.ok(rnd.status >= 400);
    const data = await rnd.json();
    assert.ok(data.error);
    assert.ok(!/[A-Za-z]:\\|\/[a-z]+\//.test(data.error)); // 不泄露本地路径

    const post1 = await post(base, { content: '新内容' });
    assert.ok(post1.status >= 400);

    assert.strictEqual(fs.readFileSync(dataFile, 'utf8'), broken); // 字节未变
  });
});

test('文件修复后 health 与接口自动恢复正常', async () => {
  const dataFile = tmpDataFile();
  fs.writeFileSync(dataFile, JSON.stringify([{ id: '1', content: '坏' }])); // 损坏
  await withServer(dataFile, async (base) => {
    assert.notStrictEqual((await fetch(`${base}/api/health`)).status, 200);

    // 修复为合法数组
    fs.writeFileSync(dataFile, JSON.stringify([
      { id: '1', content: '好', status: '已宽恕', createdAt: 't' }
    ]));
    const health = await fetch(`${base}/api/health`);
    assert.strictEqual(health.status, 200);
    const rnd = await (await fetch(`${base}/api/secrets/random`)).json();
    assert.strictEqual(rnd.hasSecret, true);
  });
});

test('外部 Origin 不被允许跨域', async () => {
  const dataFile = tmpDataFile();
  await withServer(dataFile, async (base) => {
    const res = await fetch(`${base}/api/secrets/random`, {
      headers: { Origin: 'http://evil.example.com' }
    });
    assert.notStrictEqual(res.headers.get('access-control-allow-origin'), 'http://evil.example.com');
  });
});

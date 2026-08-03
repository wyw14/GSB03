const path = require('path');
const { createApp } = require('./app');
const { createStorage } = require('./storage');

const PORT = 3005;
const SECRETS_FILE = path.join(__dirname, 'data', 'secrets.json');

const storage = createStorage(SECRETS_FILE);
const app = createApp({ storage });

// 纯本地服务，只监听回环地址
app.listen(PORT, '127.0.0.1', () => {
  console.log(`忏悔室后端服务运行在 http://localhost:${PORT}`);
});

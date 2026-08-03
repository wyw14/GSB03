const path = require('path');
const { createApp } = require('./app');

const PORT = 3005;
const host = '127.0.0.1'; // 纯本地服务：只监听回环地址
const dataFile = path.join(__dirname, 'data', 'secrets.json');

const app = createApp({ dataFile });

app.listen(PORT, host, () => {
  console.log(`忏悔室后端服务运行在 http://${host}:${PORT}`);
});

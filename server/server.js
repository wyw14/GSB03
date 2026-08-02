const path = require('path');
const { createApp } = require('./app');

const PORT = process.env.PORT ? Number(process.env.PORT) : 3005;
const host = '127.0.0.1';
const dataFile = path.join(__dirname, 'data', 'secrets.json');

const { app } = createApp({ dataFile });

// 纯本地服务，只监听回环地址，不对外暴露。
const server = app.listen(PORT, host, () => {
  console.log(`忏悔室后端服务运行在 http://${host}:${PORT}`);
});

module.exports = { app, server };

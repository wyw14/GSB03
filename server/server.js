const path = require('path');
const { createStore } = require('./store');
const { createApp } = require('./app');

const PORT = process.env.PORT || 3005;
const host = '127.0.0.1';
const dataFile = process.env.SECRETS_FILE || path.join(__dirname, 'data', 'secrets.json');

const store = createStore(dataFile);
const app = createApp({ store });

app.listen(PORT, host, () => {
  console.log(`忏悔室后端服务运行在 http://${host}:${PORT}`);
});

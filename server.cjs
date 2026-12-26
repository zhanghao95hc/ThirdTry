const { createLanServer } = require('./server/lan.cjs');
module.exports = { createLanServer };
if (require.main === module) createLanServer().then(async service => {
  const address = await service.listen(Number(process.env.PORT || 8787));
  console.log(`游戏页面和联机服务：http://localhost:${address.port}（其他玩家使用本机局域网 IP）`);
  process.once('SIGINT', () => service.close().then(() => process.exit(0)));
}).catch(error => { console.error(`联机服务启动失败：${error.message}`); process.exitCode = 1; });

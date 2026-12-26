const os = require('node:os');
const { createLanServer } = require('../server/lan.cjs');
let servicePromise;
async function startLocalServer() {
  servicePromise ||= (async () => {
    const service = await createLanServer();
    try { const address = await service.listen(0); return { service, port: address.port }; }
    catch (error) { await service.close(); throw error; }
  })().catch(error => { servicePromise = null; throw error; });
  const { port } = await servicePromise;
  const addresses = Object.values(os.networkInterfaces()).flat().filter(item => item?.family === 'IPv4' && !item.internal)
    .map(item => `http://${item.address}:${port}`);
  return { url: `ws://127.0.0.1:${port}`, addresses: addresses.length ? addresses : [`http://127.0.0.1:${port}`] };
}
async function closeLocalServer() {
  const current = servicePromise; servicePromise = null;
  if (current) await current.then(({ service }) => service.close());
}
module.exports = { startLocalServer, closeLocalServer, hasLocalServer: () => !!servicePromise };

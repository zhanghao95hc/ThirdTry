const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const iconPath = path.join(root, 'build', 'icon.ico');

module.exports = async function applyExeIcon(context) {
  if (context.electronPlatformName !== 'win32') {
    return;
  }

  const rceditPath = path.join(root, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  if (!fs.existsSync(rceditPath)) {
    throw new Error('Missing pinned rcedit dependency; run npm ci before packaging.');
  }

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const target = path.join(context.appOutDir, exeName);
  if (!fs.existsSync(target)) {
    throw new Error(`Packaged executable was not found: ${target}`);
  }

  const result = spawnSync(rceditPath, [target, '--set-icon', iconPath], {
    stdio: 'inherit'
  });

  if (result.status !== 0) {
    throw new Error(`Failed to apply Windows exe icon to ${target}.`);
  }

  console.log(`Applied Windows exe icon to ${target}.`);
};

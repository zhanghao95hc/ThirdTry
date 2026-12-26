"""Recovery downloader for official Electron assets; verifies npm's pinned checksum."""
import concurrent.futures, hashlib, json, pathlib, time, urllib.request

root = pathlib.Path(__file__).resolve().parent.parent
package = json.loads((root / 'node_modules/electron/package.json').read_text())
version = package['version']
name = f'electron-v{version}-win32-x64.zip'
expected = json.loads((root / 'node_modules/electron/checksums.json').read_text())[name]
url = f'https://github.com/electron/electron/releases/download/v{version}/{name}'
directory = root / 'output' / f'electron-parts-{version}'
directory.mkdir(exist_ok=True)
with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=30) as response:
    size = int(response.headers['Content-Length'])
    asset_url = response.url
chunk = 1024 * 1024
count = (size + chunk - 1) // chunk

def fetch(index):
    start, end = index * chunk, min(size, (index + 1) * chunk) - 1
    part = directory / str(index)
    if part.exists() and part.stat().st_size == end - start + 1:
        return
    for attempt in range(3):
        try:
            request = urllib.request.Request(asset_url, headers={'Range':f'bytes={start}-{end}'})
            with urllib.request.urlopen(request, timeout=90) as response:
                if response.status != 206:
                    raise RuntimeError('Server did not honor range')
                data = response.read(end - start + 2)
            if len(data) != end - start + 1:
                raise RuntimeError('Incomplete range')
            part.write_bytes(data)
            return
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1)

with concurrent.futures.ThreadPoolExecutor(max_workers=48) as pool:
    futures = [pool.submit(fetch, index) for index in range(count)]
    for completed, future in enumerate(concurrent.futures.as_completed(futures), 1):
        future.result()
        if completed % 16 == 0 or completed == count:
            print(f'Official download ranges: {completed}/{count}', flush=True)

destination = root / 'output' / f'official-electron-{version}-verified.zip'
digest = hashlib.sha256()
with destination.open('wb') as target:
    for index in range(count):
        data = (directory / str(index)).read_bytes()
        digest.update(data)
        target.write(data)
if digest.hexdigest() != expected:
    raise RuntimeError('Official checksum mismatch; do not install')
print(f'VERIFIED {destination} SHA256 {digest.hexdigest()}', flush=True)

"""Minimal Chrome DevTools Protocol helpers for the tests.

Launches headless Chrome, opens tabs and talks to them over the DevTools
websocket (websocket-client). Only what the tests need.
"""
import base64
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request

import websocket

CHROME_CANDIDATES = [
    os.environ.get('CHROME_PATH', ''),
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        if c and os.path.isfile(c):
            return c
    raise SystemExit('Chrome not found; set CHROME_PATH')


def free_port(preferred=None):
    if preferred:
        with socket.socket() as s:
            try:
                s.bind(('127.0.0.1', preferred))
                return preferred
            except OSError:
                pass
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


class CDPError(Exception):
    pass


class Tab:
    def __init__(self, browser, target):
        self.browser = browser
        self.id = target['id']
        self.ws = websocket.create_connection(target['webSocketDebuggerUrl'], timeout=60, suppress_origin=True)
        self._id = 0
        self.events = []

    def send(self, method, params=None, timeout=60):
        self._id += 1
        mid = self._id
        self.ws.send(json.dumps({'id': mid, 'method': method, 'params': params or {}}))
        end = time.time() + timeout
        while time.time() < end:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == mid:
                if 'error' in msg:
                    raise CDPError('%s: %s' % (method, msg['error']))
                return msg.get('result', {})
            if 'method' in msg:
                self.events.append(msg)
        raise CDPError('timeout waiting for ' + method)

    def wait_event(self, name, timeout=30, predicate=None):
        for i, e in enumerate(self.events):
            if e['method'] == name and (predicate is None or predicate(e)):
                return self.events.pop(i)
        end = time.time() + timeout
        self.ws.settimeout(timeout)
        while time.time() < end:
            msg = json.loads(self.ws.recv())
            if msg.get('method') == name and (predicate is None or predicate(msg)):
                return msg
            if 'method' in msg:
                self.events.append(msg)
        raise CDPError('timeout waiting for event ' + name)

    def navigate(self, url, timeout=45):
        self.send('Page.enable')
        self.events = [e for e in self.events if e['method'] != 'Page.loadEventFired']
        res = self.send('Page.navigate', {'url': url})
        if res.get('errorText'):
            raise CDPError('navigation failed: %s (%s)' % (res['errorText'], url))
        self.wait_event('Page.loadEventFired', timeout=timeout)
        return res

    def evaluate(self, expression, await_promise=True, context_id=None, timeout=60):
        params = {
            'expression': expression,
            'awaitPromise': await_promise,
            'returnByValue': True,
            'userGesture': True,
        }
        if context_id:
            params['contextId'] = context_id
        res = self.send('Runtime.evaluate', params, timeout=timeout)
        if res.get('exceptionDetails'):
            d = res['exceptionDetails']
            text = (d.get('exception') or {}).get('description') or d.get('text')
            raise CDPError('evaluation failed: %s' % text)
        return res['result'].get('value')

    def isolated_world(self, name='doruva-test'):
        tree = self.send('Page.getFrameTree')
        frame_id = tree['frameTree']['frame']['id']
        res = self.send('Page.createIsolatedWorld', {'frameId': frame_id, 'worldName': name, 'grantUniveralAccess': False})
        return res['executionContextId']

    def set_viewport(self, width, height, scale=1, dark=None):
        self.send('Emulation.setDeviceMetricsOverride', {'width': width, 'height': height, 'deviceScaleFactor': scale, 'mobile': False})
        if dark is not None:
            self.send('Emulation.setEmulatedMedia', {'features': [{'name': 'prefers-color-scheme', 'value': 'dark' if dark else 'light'}]})

    def screenshot(self, path, clip=None):
        self.send('Page.bringToFront')
        params = {'format': 'png', 'captureBeyondViewport': False}
        if clip:
            params['clip'] = dict(clip, scale=1)
        data = self.send('Page.captureScreenshot', params)['data']
        with open(path, 'wb') as f:
            f.write(base64.b64decode(data))
        return path

    def wait_for(self, expression, timeout=20, interval=0.1):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if self.evaluate(expression, await_promise=False):
                    return True
            except CDPError:
                pass
            time.sleep(interval)
        raise CDPError('condition not met: ' + expression)

    def close(self):
        try:
            self.ws.close()
        finally:
            self.browser.close_target(self.id)


class PipeConnection:
    """DevTools over --remote-debugging-pipe (NUL-separated JSON messages).

    Extensions.loadUnpacked is only available on a pipe connection, so the
    browser is started with both a pipe (for loading the extension) and a
    port (for everything else).
    """

    def __init__(self, write_file, read_file):
        self.w = write_file
        self.r = read_file
        self._id = 0
        self._lock = threading.Lock()
        self._responses = {}
        self._cond = threading.Condition()
        threading.Thread(target=self._read_loop, daemon=True).start()

    def _read_loop(self):
        buf = bytearray()
        while True:
            chunk = self.r.read(1)
            if not chunk:
                return
            if chunk == b'\0':
                msg = json.loads(buf.decode('utf-8'))
                buf.clear()
                if 'id' in msg:
                    with self._cond:
                        self._responses[msg['id']] = msg
                        self._cond.notify_all()
            else:
                buf += chunk

    def send(self, method, params=None, timeout=30):
        with self._lock:
            self._id += 1
            mid = self._id
            self.w.write(json.dumps({'id': mid, 'method': method, 'params': params or {}}).encode('utf-8') + b'\0')
        end = time.time() + timeout
        with self._cond:
            while mid not in self._responses:
                left = end - time.time()
                if left <= 0:
                    raise CDPError('timeout waiting for ' + method)
                self._cond.wait(left)
            msg = self._responses.pop(mid)
        if 'error' in msg:
            raise CDPError('%s: %s' % (method, msg['error']))
        return msg.get('result', {})


def _spawn_with_pipe(args):
    """Start Chrome with a DevTools pipe. Returns (process, PipeConnection)."""
    to_chrome_r, to_chrome_w = os.pipe()
    from_chrome_r, from_chrome_w = os.pipe()
    if os.name == 'nt':
        import msvcrt
        h_in = msvcrt.get_osfhandle(to_chrome_r)
        h_out = msvcrt.get_osfhandle(from_chrome_w)
        os.set_handle_inheritable(h_in, True)
        os.set_handle_inheritable(h_out, True)
        si = subprocess.STARTUPINFO()
        si.lpAttributeList = {'handle_list': [h_in, h_out]}
        args = args + ['--remote-debugging-pipe', '--remote-debugging-io-pipes=%d,%d' % (h_in, h_out)]
        proc = subprocess.Popen(args, startupinfo=si, close_fds=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        def child_fds():
            os.dup2(to_chrome_r, 3)
            os.dup2(from_chrome_w, 4)
        proc = subprocess.Popen(args + ['--remote-debugging-pipe'], preexec_fn=child_fds, pass_fds=(3, 4),
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    os.close(to_chrome_r)
    os.close(from_chrome_w)
    conn = PipeConnection(os.fdopen(to_chrome_w, 'wb', buffering=0), os.fdopen(from_chrome_r, 'rb', buffering=0))
    return proc, conn


class Browser:
    def __init__(self, extension_dir=None, port=None, lang='en-US', extra_args=None):
        self.chrome = find_chrome()
        self.port = port or free_port(9333)
        self.profile = tempfile.mkdtemp(prefix='dsi-chrome-')
        self.extension_id = None
        self.pipe = None
        args = [
            self.chrome,
            '--headless=new',
            '--remote-debugging-port=%d' % self.port,
            '--remote-allow-origins=*',
            '--user-data-dir=' + self.profile,
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-background-networking',
            '--disable-component-update',
            '--disable-sync',
            '--hide-scrollbars',
            '--lang=' + lang,
            '--window-size=1280,800',
        ] + list(extra_args or [])
        if extension_dir:
            # Branded Chrome ignores --load-extension since version 137. The
            # supported replacement is Extensions.loadUnpacked over a pipe.
            args += ['--enable-unsafe-extension-debugging', 'about:blank']
            self.proc, self.pipe = _spawn_with_pipe(args)
            self._wait_ready()
            self.extension_id = self.pipe.send('Extensions.loadUnpacked', {'path': extension_dir})['id']
        else:
            args.append('about:blank')
            self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self._wait_ready()

    def _wait_ready(self, timeout=30):
        end = time.time() + timeout
        while time.time() < end:
            try:
                urllib.request.urlopen('http://127.0.0.1:%d/json/version' % self.port, timeout=2).read()
                return
            except Exception:
                time.sleep(0.2)
        raise CDPError('Chrome did not start')

    def _json(self, path, method='GET'):
        req = urllib.request.Request('http://127.0.0.1:%d%s' % (self.port, path), method=method)
        return json.loads(urllib.request.urlopen(req, timeout=10).read().decode('utf-8'))

    def version(self):
        return self._json('/json/version')

    def targets(self):
        return self._json('/json/list')

    def new_tab(self, url='about:blank'):
        target = self._json('/json/new?' + urllib.request.quote(url, safe=':/?=&%#'), method='PUT')
        tab = Tab(self, target)
        tab.send('Page.enable')
        tab.send('Runtime.enable')
        return tab

    def close_target(self, target_id):
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/json/close/%s' % (self.port, target_id), timeout=5).read()
        except Exception:
            pass

    def close(self):
        try:
            self.proc.terminate()
            self.proc.wait(15)
        except Exception:
            self.proc.kill()
        shutil.rmtree(self.profile, ignore_errors=True)


class FixtureServer:
    """Runs tests/server.py in a subprocess."""

    def __init__(self, port=None):
        here = os.path.dirname(os.path.abspath(__file__))
        self.port = free_port(port or 8765)
        self.proc = subprocess.Popen(
            [os.sys.executable, os.path.join(here, 'server.py'), '--port', str(self.port)],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.origin = 'http://127.0.0.1:%d' % self.port
        end = time.time() + 15
        while time.time() < end:
            try:
                urllib.request.urlopen(self.origin + '/lab.html', timeout=2).read()
                return
            except Exception:
                time.sleep(0.1)
        raise CDPError('fixture server did not start')

    def url(self, path):
        return self.origin + path

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except Exception:
            self.proc.kill()


def collector_source(root):
    """collector.js as a plain function declaration, ready for Runtime.evaluate."""
    with open(os.path.join(root, 'src', 'collector.js'), encoding='utf-8') as f:
        src = f.read()
    return src.replace('export async function collectPage', 'async function collectPage', 1)

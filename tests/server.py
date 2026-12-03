"""Fixture server for the tests and screenshots.

Built on http.server (the same server as `python -m http.server`) with three
additions the tests need: {{ORIGIN}} in fixture files is replaced with the
server origin, a few paths send extra response headers or status codes, and
the extension source is exposed under /__ext/ so the test lab page can
import analyze.js as an ES module.

    python tests/server.py --port 8765
"""
import argparse
import http.server
import os
import socketserver

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, 'fixtures')
EXT_ROOT = os.path.dirname(HERE)

EXTRA_HEADERS = {
    '/header-noindex.html': {'X-Robots-Tag': 'googlebot: noindex, nofollow'},
    '/good.html': {'X-Robots-Tag': 'max-image-preview:large'},
}
STATUS = {
    '/gone.html': 410,
}
REDIRECTS = {
    '/old-page': '/good.html',
}
TEXT_TYPES = ('.html', '.txt', '.xml', '.json')


class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = 'FixtureServer/1.0'

    def log_message(self, fmt, *args):  # keep test output readable
        pass

    def _origin(self):
        return 'http://' + self.headers.get('Host', '127.0.0.1')

    def _resolve(self):
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        if path.startswith('/__ext/'):
            rel = path[len('/__ext/'):]
            base = EXT_ROOT
        else:
            rel = path.lstrip('/') or 'index.html'
            base = FIXTURES
        full = os.path.normpath(os.path.join(base, rel))
        if not full.startswith(os.path.normpath(base)):
            return None, path
        return full, path

    def _send(self, head_only):
        full, path = self._resolve()
        if path in REDIRECTS:
            self.send_response(301)
            self.send_header('Location', REDIRECTS[path])
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if not full or not os.path.isfile(full):
            body = b'<!doctype html><title>Not found</title><h1>Not found</h1>'
            self.send_response(404)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
            return
        with open(full, 'rb') as f:
            data = f.read()
        if full.endswith(TEXT_TYPES):
            data = data.replace(b'{{ORIGIN}}', self._origin().encode())
        ctype = self.guess_type(full)
        if full.endswith(('.html', '.txt', '.js', '.json', '.css')):
            ctype += '; charset=utf-8'
        if full.endswith('.js'):
            ctype = 'text/javascript; charset=utf-8'
        self.send_response(STATUS.get(path, 200))
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        for k, v in EXTRA_HEADERS.get(path, {}).items():
            self.send_header(k, v)
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def do_GET(self):
        self._send(False)

    def do_HEAD(self):
        self._send(True)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    args = ap.parse_args()
    with Server(('127.0.0.1', args.port), Handler) as srv:
        print('serving on http://127.0.0.1:%d' % args.port, flush=True)
        srv.serve_forever()


if __name__ == '__main__':
    main()

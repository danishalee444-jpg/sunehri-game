"""Static dev server: python -I tools/serve.py [port]"""
import http.server, sys, functools
from pathlib import Path
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.webp': 'image/webp'}
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
root = Path(__file__).resolve().parent.parent / 'www'
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8123), functools.partial(H, directory=str(root))).serve_forever()

#!/usr/bin/env python3
"""模擬器開發用伺服器：與 `python3 -m http.server` 相同，但一律回 `Cache-Control: no-store`，
改完程式重新整理就一定是新版 (不會被瀏覽器快取住舊的 .js / 手機框網頁)。

用法：python3 simulator/tools/serve.py [port]    (預設 8765，根目錄為 simulator/)
"""
import functools
import http.server
import os
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    handler = functools.partial(NoCacheHandler, directory=root)
    with http.server.ThreadingHTTPServer(('', port), handler) as httpd:
        print(f'模擬器：http://127.0.0.1:{port}/  (不快取)')
        httpd.serve_forever()


if __name__ == '__main__':
    main()

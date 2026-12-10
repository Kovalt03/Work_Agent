import json, sqlite3
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
ROOT=Path(__file__).parent
DB=ROOT/'data/workspace.db'
def conn():
 c=sqlite3.connect(DB); c.execute('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, payload TEXT)'); return c
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*a,**kw): super().__init__(*a,directory=str(ROOT/'static'),**kw)
 def do_GET(self):
  if self.path=='/api/state':
   with conn() as c: row=c.execute('SELECT payload FROM state WHERE id=1').fetchone()
   self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write((row[0] if row else 'null').encode()); return
  super().do_GET()
 def do_POST(self):
  if self.path!='/api/state': self.send_error(404); return
  try:
   n=int(self.headers.get('Content-Length',0))
   if n>2000000: raise ValueError('too large')
   data=json.loads(self.rfile.read(n))
   if not isinstance(data,dict) or not all(isinstance(data.get(k),list) for k in ('tasks','messages','replies')): raise ValueError('invalid state')
   with conn() as c: c.execute('INSERT OR REPLACE INTO state VALUES (1,?)',(json.dumps(data,ensure_ascii=False),))
   self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b'{"ok":true}')
  except (ValueError,TypeError): self.send_error(400,'Invalid JSON state')
if __name__=='__main__':
 print('Local: http://127.0.0.1:8765',flush=True)
 ThreadingHTTPServer(('127.0.0.1',8765),Handler).serve_forever()

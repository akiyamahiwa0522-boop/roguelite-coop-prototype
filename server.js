// 静的配信 + オンライン中継（WebSocket）。ゲームの進行はホスト（P1）が担当し、
// サーバーは入力・状態・画面フェーズをもう片方へ中継するだけ。依存は ws のみ。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('not found: ' + urlPath); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map(); // code -> { host, guest }
const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const peerOf = ws => {
  const room = rooms.get(ws.roomCode);
  if (!room) return null;
  return ws.slot === 'p1' ? room.guest : room.host;
};
const newCode = () => { let c; do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(c)); return c; };

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'create') {
      const code = newCode();
      rooms.set(code, { host: ws, guest: null });
      ws.roomCode = code; ws.slot = 'p1';
      return send(ws, { type: 'created', code, slot: 'p1' });
    }
    if (m.type === 'join') {
      const room = rooms.get(String(m.code || '').trim());
      if (!room) return send(ws, { type: 'error', msg: 'その部屋コードは見つからないよ' });
      if (room.guest) return send(ws, { type: 'error', msg: 'その部屋はもう満員だよ' });
      room.guest = ws; ws.roomCode = room.host.roomCode; ws.slot = 'p2';
      send(ws, { type: 'joined', code: ws.roomCode, slot: 'p2' });
      send(room.host, { type: 'paired' });
      return send(ws, { type: 'paired' });
    }
    // それ以外はすべて相方へ中継（input / state / phase / select / start）
    const peer = peerOf(ws);
    if (peer) send(peer, m);
  });
  ws.on('close', () => {
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    const peer = peerOf(ws);
    if (peer) send(peer, { type: 'peer-left' });
    if (ws.slot === 'p1') rooms.delete(ws.roomCode);
    else room.guest = null;
  });
});

server.listen(PORT, () => console.log(`▶ http://localhost:${PORT} で起動中（オンライン中継つき）。止めるときは Ctrl+C`));

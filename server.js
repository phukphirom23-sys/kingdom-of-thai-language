// Kingdom of Thai Language Mysteries - เซิร์ฟเวอร์ห้องเล่นหลายคน
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
let HOST_KEY = process.env.HOST_KEY;
if (!HOST_KEY) { HOST_KEY = Math.random().toString(36).slice(2, 8); console.log('HOST_KEY (สุ่มให้):', HOST_KEY); }
const ADMIN_TOPICS = new Set(['go', 'reset', 'key']);   // เฉพาะ host
const OPEN_TOPICS = new Set(['atk']);                    // ผู้เล่นทุกคนส่งได้
const NAME = /^[a-z0-9][a-z0-9_.-]{0,47}$/;
const MAX_ROOMS = 50, MAX_PEERS = 60;

const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/healthz') { res.end('ok'); return; }
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    return;
  }
  res.writeHead(404); res.end('not found');
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });
const rooms = new Map();            // ชื่อห้อง -> Map(peerId -> {ws, presence})
let nextId = 1;
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const others = (room, id, o) => { const s = JSON.stringify(o); for (const [k, p] of room) if (k !== id && p.ws.readyState === 1) p.ws.send(s); };

wss.on('connection', ws => {
  ws.alive = true; ws.cnt = 0; ws.room = null; ws.id = null; ws.admin = false;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => {
    if (++ws.cnt > 100) return;     // กันส่งถี่เกิน (100 ข้อความ/วินาที)
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'join') {
      if (ws.room) return;
      const name = String(m.room || '').toLowerCase();
      if (!NAME.test(name)) return send(ws, { t: 'err', code: 'invalid_argument' });
      const admin = !!m.key && m.key === HOST_KEY;
      let room = rooms.get(name);
      if (!room) {
        if (!admin) return send(ws, { t: 'err', code: 'no_room' });   // มีแต่ host ที่สร้างห้องได้
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', code: 'limit_reached' });
        room = new Map(); rooms.set(name, room);
      }
      if (room.size >= MAX_PEERS) return send(ws, { t: 'err', code: 'limit_reached' });
      ws.id = 'p' + (nextId++); ws.room = name; ws.admin = admin;
      send(ws, { t: 'joined', peer: ws.id, admin, peers: [...room].map(([k, v]) => ({ peer: k, presence: v.presence })) });
      room.set(ws.id, { ws, presence: {} });
      others(room, ws.id, { t: 'pj', peer: ws.id });
      return;
    }
    const room = ws.room && rooms.get(ws.room);
    if (!room) return;

    if (m.t === 'pr') {
      if (!m.data || typeof m.data !== 'object' || Array.isArray(m.data)) return;
      const p = room.get(ws.id); p.presence = m.data;
      others(room, ws.id, { t: 'pr', peer: ws.id, presence: m.data });
    } else if (m.t === 'emit') {
      const topic = String(m.topic || '');
      const ok = OPEN_TOPICS.has(topic) || (ADMIN_TOPICS.has(topic) && ws.admin);
      if (!ok) return send(ws, { t: 'ack', rid: m.rid, code: 'not_permitted' });
      others(room, ws.id, { t: 'msg', topic, data: m.data === undefined ? null : m.data, from: ws.id });
      send(ws, { t: 'ack', rid: m.rid });
    }
  });
  ws.on('close', () => {
    const room = ws.room && rooms.get(ws.room);
    if (!room) return;
    room.delete(ws.id);
    others(room, ws.id, { t: 'left', peer: ws.id });
    if (room.size === 0) rooms.delete(ws.room);
  });
});

setInterval(() => { wss.clients.forEach(c => { c.cnt = 0; }); }, 1000);
setInterval(() => { wss.clients.forEach(c => { if (!c.alive) return c.terminate(); c.alive = false; c.ping(); }); }, 30000);

server.listen(PORT, () => {
  console.log('เปิดเซิร์ฟเวอร์แล้ว');
  console.log('ครู (host) เปิด:  http://localhost:' + PORT + '/?host=' + HOST_KEY);
  const nets = require('os').networkInterfaces();
  for (const k in nets) for (const n of nets[k]) if (n.family === 'IPv4' && !n.internal)
    console.log('นักเรียนในห้อง (Wi-Fi เดียวกัน) เปิด:  http://' + n.address + ':' + PORT);
});

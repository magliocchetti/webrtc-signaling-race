// Static file server + a tiny WebSocket signaling relay for 1:1 rooms.
// The server never looks inside SDP: it only forwards JSON between the two peers.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!/^[\w.-]+$/.test(file)) return res.writeHead(404).end('not found');
  try {
    const body = await readFile(join(PUBLIC_DIR, file));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

const rooms = new Map(); // room name -> Set of sockets (at most 2)

new WebSocketServer({ server }).on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const roomName = params.get('room') || 'demo';
  // Test knob: hold offers/answers addressed to this client for `delay` ms,
  // while ICE candidates go through at once. This makes candidates overtake
  // the description, i.e. it reproduces the race on demand.
  ws.delay = Number(params.get('delay')) || 0;

  const room = rooms.get(roomName) ?? new Set();
  rooms.set(roomName, room);
  if (room.size >= 2) return ws.close(4000, 'room full');

  // Perfect negotiation needs exactly one polite and one impolite peer.
  const other = [...room][0];
  ws.polite = other ? !other.polite : false;
  room.add(ws);
  send(ws, { type: 'joined', polite: ws.polite, peerPresent: Boolean(other) });
  if (other) send(other, { type: 'peer-joined' });

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const peer = [...room].find((s) => s !== ws);
    if (!peer) return;
    if (msg.description && peer.delay) setTimeout(() => send(peer, msg), peer.delay);
    else send(peer, msg);
  });

  ws.on('close', () => {
    room.delete(ws);
    for (const s of room) send(s, { type: 'peer-left' });
    if (room.size === 0) rooms.delete(roomName);
  });
});

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

server.listen(PORT, () => console.log(`listening on http://localhost:${PORT}`));

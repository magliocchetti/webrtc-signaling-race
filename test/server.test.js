// Starts the real server and checks room roles, relaying, and the delay knob.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import WebSocket from 'ws';

const PORT = 3999;
let server;

before(async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) } });
  await once(server.stdout, 'data');
});
after(() => server.kill());

async function join(query) {
  const ws = new WebSocket(`ws://localhost:${PORT}/?${query}`);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  await once(ws, 'open');
  ws.next = async () => { while (!inbox.length) await new Promise((r) => setTimeout(r, 5)); return inbox.shift(); };
  return ws;
}

test('serves the page', async () => {
  const res = await fetch(`http://localhost:${PORT}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /WebRTC signaling race/);
});

test('one polite and one impolite peer per room, messages are relayed', async () => {
  const a = await join('room=t1');
  assert.deepEqual(await a.next(), { type: 'joined', polite: false, peerPresent: false });
  const b = await join('room=t1');
  assert.deepEqual(await b.next(), { type: 'joined', polite: true, peerPresent: true });
  assert.deepEqual(await a.next(), { type: 'peer-joined' });
  a.send(JSON.stringify({ candidate: { candidate: 'x' } }));
  assert.deepEqual(await b.next(), { candidate: { candidate: 'x' } });
  b.close();
  assert.deepEqual(await a.next(), { type: 'peer-left' });
  a.close();
});

test('with a delay, candidates overtake the description', async () => {
  const a = await join('room=t2');
  const b = await join('room=t2&delay=200');
  await a.next(); await a.next(); await b.next();
  a.send(JSON.stringify({ description: { type: 'offer', sdp: 'v=0' } }));
  a.send(JSON.stringify({ candidate: { candidate: 'c1' } }));
  assert.ok((await b.next()).candidate);
  assert.ok((await b.next()).description);
  a.close(); b.close();
});

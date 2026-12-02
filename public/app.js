// Page wiring: camera, signaling socket, and the RTCPeerConnection lifecycle.
import { createNegotiator } from './negotiation.js';
import { watchQuality } from './stats.js';

const params = new URLSearchParams(location.search);
const room = params.get('room') || 'demo';
const mode = params.get('mode') === 'naive' ? 'naive' : 'fixed';
const delay = Number(params.get('delay')) || 0;
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]; // public STUN only

const $ = (id) => document.getElementById(id);
let localStream, pc, negotiator, polite, startedAt, stopQuality;

$('mode').textContent = `mode: ${mode} · signaling delay: ${delay} ms · room: ${room}`;

function log(text, level = 'info') {
  const line = document.createElement('div');
  line.className = level;
  line.textContent = `${new Date().toISOString().slice(11, 23)}  ${text}`;
  $('log').prepend(line);
  console.log(text);
}

function showState() {
  $('state').textContent = pc
    ? `connection: ${pc.connectionState} · ice: ${pc.iceConnectionState} · signaling: ${pc.signalingState}`
    : 'waiting for the other peer…';
}

function startPeer(isCaller) {
  startedAt = performance.now();
  pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  negotiator = createNegotiator({ pc, send, polite, mode, log });
  pc.ontrack = ({ streams }) => { $('remote').srcObject = streams[0]; };
  pc.oniceconnectionstatechange = pc.onsignalingstatechange = showState;
  pc.onconnectionstatechange = () => {
    showState();
    if (pc.connectionState === 'connected') log(`connected in ${Math.round(performance.now() - startedAt)} ms`);
  };
  stopQuality = watchQuality(pc, $('quality'));
  for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
  if (isCaller) negotiator.start();
  showState();
}

function closePeer() {
  stopQuality?.();
  pc?.close();
  pc = negotiator = null;
  $('remote').srcObject = null;
  showState();
}

localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
$('local').srcObject = localStream;
// Time to first remote frame: what a viewer actually feels when joining.
$('remote').onloadeddata = () => log(`first remote frame after ${Math.round(performance.now() - startedAt)} ms`);

const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/?room=${encodeURIComponent(room)}&delay=${delay}`;
const ws = new WebSocket(wsUrl);
function send(msg) { ws.send(JSON.stringify(msg)); }

ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  switch (msg.type) {
    case 'joined':
      polite = msg.polite;
      log(`joined as the ${polite ? 'polite' : 'impolite'} peer`);
      if (msg.peerPresent) startPeer(false);
      break;
    case 'peer-joined':
      log('the other peer joined');
      closePeer();     // never reuse a connection from a previous session
      startPeer(true); // in naive mode the peer already in the room makes the offer
      break;
    case 'peer-left':
      log('the other peer left (closed the tab or refreshed)');
      closePeer();
      break;
    default:
      negotiator?.handle(msg);
  }
};
ws.onclose = ({ reason }) => log(`signaling closed ${reason}`, 'error');
addEventListener('pagehide', () => ws.close());
showState();

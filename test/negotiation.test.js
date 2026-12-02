// Unit tests for negotiation.js with a fake RTCPeerConnection that follows the
// browser rule that matters here: addIceCandidate() rejects while there is no
// remote description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNegotiator } from '../public/negotiation.js';

const tick = () => new Promise((r) => setTimeout(r, 5));

class FakePeerConnection {
  signalingState = 'stable';
  localDescription = null;
  remoteDescription = null;
  candidates = [];

  async createOffer() { return { type: 'offer', sdp: 'local-offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'local-answer' }; }

  async setLocalDescription(desc) {
    await tick();
    if (!desc) desc = this.signalingState === 'have-remote-offer' ? await this.createAnswer() : await this.createOffer();
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
  }

  async setRemoteDescription(desc) {
    await tick();
    if (desc.type === 'offer' && this.signalingState === 'have-local-offer') this.rolledBack = true;
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
  }

  async addIceCandidate(candidate) {
    if (!this.remoteDescription) {
      const err = new Error('The remote description was null');
      err.name = 'InvalidStateError';
      throw err;
    }
    this.candidates.push(candidate);
  }
}

function setup(mode, polite = true) {
  const pc = new FakePeerConnection();
  const sent = [];
  const logs = [];
  const negotiator = createNegotiator({ pc, polite, mode, send: (m) => sent.push(m), log: (t) => logs.push(t) });
  return { pc, sent, logs, negotiator };
}

const offer = { description: { type: 'offer', sdp: 'remote-offer' } };
const cand = (n) => ({ candidate: { candidate: `candidate:${n}`, sdpMid: '0' } });

test('naive: candidates that arrive before the offer are lost', async () => {
  const { pc, sent, logs, negotiator } = setup('naive');
  await negotiator.handle(cand(1));
  await negotiator.handle(cand(2));
  await negotiator.handle(offer);
  assert.equal(pc.candidates.length, 0);
  assert.equal(logs.filter((l) => l.includes('InvalidStateError')).length, 2);
  assert.equal(sent.at(-1).description.type, 'answer'); // looks fine, but ICE has nothing to work with
});

test('fixed: early candidates are buffered and added after setRemoteDescription', async () => {
  const { pc, sent, negotiator } = setup('fixed');
  negotiator.handle(cand(1));
  negotiator.handle(cand(2));
  await negotiator.handle(offer);
  assert.deepEqual(pc.candidates.map((c) => c.candidate), ['candidate:1', 'candidate:2']);
  assert.equal(sent.at(-1).description.type, 'answer');
});

test('fixed: messages are handled one at a time, in arrival order', async () => {
  const { pc, negotiator } = setup('fixed');
  // Fired back to back without awaiting, like socket messages arriving together.
  negotiator.handle(offer);
  negotiator.handle(cand(1));
  await negotiator.handle(cand(2));
  assert.deepEqual(pc.candidates.map((c) => c.candidate), ['candidate:1', 'candidate:2']);
});

test('fixed: on an offer collision the impolite peer ignores the incoming offer', async () => {
  const { pc, sent, logs, negotiator } = setup('fixed', false);
  const making = pc.onnegotiationneeded(); // we start our own offer
  await negotiator.handle(offer);          // and theirs arrives meanwhile
  await making;
  assert.equal(pc.remoteDescription, null);
  assert.ok(logs.some((l) => l.includes('impolite peer ignores')));
  assert.deepEqual(sent.map((m) => m.description?.type), ['offer']); // only our own offer
});

test('fixed: on an offer collision the polite peer rolls back and answers', async () => {
  const { pc, sent, negotiator } = setup('fixed', true);
  const making = pc.onnegotiationneeded();
  await negotiator.handle(offer);
  await making;
  assert.equal(pc.remoteDescription.sdp, 'remote-offer');
  assert.ok(sent.some((m) => m.description?.type === 'answer'));
});

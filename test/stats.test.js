// summarize() turns a getStats() report into the few numbers worth watching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../public/stats.js';

const report = (entries) => new Map(entries.map((e) => [e.id, e]));
const base = [
  { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
  { id: 'P', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R',
    currentRoundTripTime: 0.042, availableOutgoingBitrate: 1_500_000 },
  { id: 'L', type: 'local-candidate', candidateType: 'srflx' },
  { id: 'R', type: 'remote-candidate', candidateType: 'host' },
];
const video = (t, bytes, received, lost, delay, emitted) => ({
  id: 'V', type: 'inbound-rtp', kind: 'video', timestamp: t, bytesReceived: bytes,
  packetsReceived: received, packetsLost: lost, jitter: 0.012, jitterBufferDelay: delay,
  jitterBufferEmittedCount: emitted, framesPerSecond: 30, frameWidth: 640, frameHeight: 480, freezeCount: 0,
});

test('reads the selected path and round-trip time', () => {
  const { out } = summarize(report(base));
  assert.equal(out.rttMs, 42);
  assert.equal(out.path, 'srflx → host');
  assert.equal(out.outKbps, 1500);
});

test('computes bitrate, loss and jitter buffer delay over the last interval', () => {
  const first = summarize(report([...base, video(1000, 0, 0, 0, 0, 0)]));
  const { out } = summarize(report([...base, video(2000, 125_000, 990, 10, 1.5, 30)]), first.prev);
  assert.equal(out.videoKbps, 1000); // 125 kB in 1 s
  assert.equal(out.lossPct, 1);      // 10 lost out of 1000
  assert.equal(out.bufferMs, 50);    // 1.5 s spread over 30 frames
  assert.equal(out.jitterMs, 12);
  assert.equal(out.resolution, '640x480');
});

test('an empty report gives an empty summary', () => {
  assert.deepEqual(summarize(new Map()).out, {});
});

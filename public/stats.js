// Live call quality from getStats(): the numbers you watch to keep latency low.
// summarize() is a pure function, so it can be tested without a browser.

export function summarize(report, prev = {}) {
  const stats = [...report.values()];
  const byId = new Map(stats.map((s) => [s.id, s]));
  const transport = stats.find((s) => s.type === 'transport');
  const pair = byId.get(transport?.selectedCandidatePairId) ??
    stats.find((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded');
  const video = stats.find((s) => s.type === 'inbound-rtp' && s.kind === 'video');
  const audio = stats.find((s) => s.type === 'inbound-rtp' && s.kind === 'audio');

  const out = {};
  if (pair) {
    out.rttMs = ms(pair.currentRoundTripTime);
    out.path = `${byId.get(pair.localCandidateId)?.candidateType ?? '?'} → ${byId.get(pair.remoteCandidateId)?.candidateType ?? '?'}`;
    out.outKbps = pair.availableOutgoingBitrate ? Math.round(pair.availableOutgoingBitrate / 1000) : undefined;
  }
  if (video) {
    out.videoKbps = kbps(video, prev.video);
    out.fps = video.framesPerSecond;
    out.resolution = video.frameWidth ? `${video.frameWidth}x${video.frameHeight}` : undefined;
    out.lossPct = lossPct(video, prev.video);
    out.jitterMs = ms(video.jitter);
    // Average time a frame waited in the jitter buffer during the last interval.
    out.bufferMs = video.jitterBufferEmittedCount > (prev.video?.jitterBufferEmittedCount ?? 0)
      ? Math.round(1000 * (video.jitterBufferDelay - (prev.video?.jitterBufferDelay ?? 0)) /
          (video.jitterBufferEmittedCount - (prev.video?.jitterBufferEmittedCount ?? 0)))
      : undefined;
    out.freezes = video.freezeCount;
  }
  if (audio) out.audioJitterMs = ms(audio.jitter);
  return { out, prev: { video } };
}

const ms = (seconds) => (seconds === undefined ? undefined : Math.round(seconds * 1000));

function kbps(now, before) {
  if (!before) return undefined;
  const seconds = (now.timestamp - before.timestamp) / 1000;
  return seconds > 0 ? Math.round((8 * (now.bytesReceived - before.bytesReceived)) / seconds / 1000) : undefined;
}

function lossPct(now, before) {
  const lost = now.packetsLost - (before?.packetsLost ?? 0);
  const got = now.packetsReceived - (before?.packetsReceived ?? 0);
  return lost + got > 0 ? Math.round((1000 * lost) / (lost + got)) / 10 : 0;
}

// Polls getStats() once a second and renders the summary into `el`.
export function watchQuality(pc, el) {
  let prev = {};
  const timer = setInterval(async () => {
    if (pc.connectionState === 'closed') return clearInterval(timer);
    const summary = summarize(await pc.getStats(), prev);
    prev = summary.prev;
    el.textContent = Object.entries(summary.out)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');
  }, 1000);
  return () => clearInterval(timer);
}

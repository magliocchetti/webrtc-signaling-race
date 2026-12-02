// The part that matters: how one peer handles signaling messages for its
// RTCPeerConnection. Two versions side by side.
//
//   naive: handle each message as soon as it arrives. If an ICE candidate gets
//          there before the offer/answer, addIceCandidate() throws because
//          there is no remote description yet, and the candidate is lost.
//   fixed: one message at a time, in arrival order; candidates that arrive
//          early are buffered and added right after setRemoteDescription();
//          offer collisions are resolved with "perfect negotiation".

export function createNegotiator({ pc, send, polite, mode = 'fixed', log = () => {} }) {
  pc.onicecandidate = ({ candidate }) => candidate && send({ candidate });
  return mode === 'naive' ? naive({ pc, send, log }) : fixed({ pc, send, polite, log });
}

function naive({ pc, send, log }) {
  // Classic caller/callee: the caller calls start(), the callee only answers.
  // The offer/answer objects carry no candidates: all of them trickle separately.
  async function start() {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ description: offer });
  }

  async function handle({ description, candidate }) {
    try {
      if (description) {
        await pc.setRemoteDescription(description);
        if (description.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          send({ description: answer });
        }
      } else if (candidate) {
        await pc.addIceCandidate(candidate); // fails if no remote description yet
      }
    } catch (err) {
      log(`dropped message: ${err.name}: ${err.message}`, 'error');
    }
  }

  return { start, handle };
}

function fixed({ pc, send, polite, log }) {
  let makingOffer = false;     // true while we are creating/sending our own offer
  let ignoreOffer = false;     // true if we (impolite) chose to ignore their offer
  let pending = [];            // candidates that arrived before the remote description
  let queue = Promise.resolve(); // processes one message at a time

  // Both peers negotiate whenever the browser says it is needed.
  pc.onnegotiationneeded = async () => {
    try {
      makingOffer = true;
      await pc.setLocalDescription(); // creates the right offer for the current state
      send({ description: pc.localDescription });
    } catch (err) {
      log(`negotiation failed: ${err.message}`, 'error');
    } finally {
      makingOffer = false;
    }
  };

  function handle(msg) {
    queue = queue.then(() => process(msg)).catch((err) => log(`signaling error: ${err.message}`, 'error'));
    return queue;
  }

  async function process({ description, candidate }) {
    if (description) {
      const collision = description.type === 'offer' && (makingOffer || pc.signalingState !== 'stable');
      ignoreOffer = !polite && collision;
      if (ignoreOffer) {
        log('offer collision: impolite peer ignores the incoming offer');
        return;
      }
      if (collision) log('offer collision: polite peer rolls back and accepts');
      await pc.setRemoteDescription(description); // a polite peer rolls back implicitly
      await flushPending();
      if (description.type === 'offer') {
        await pc.setLocalDescription(); // creates the answer
        send({ description: pc.localDescription });
      }
    } else if (candidate) {
      if (!pc.remoteDescription) {
        pending.push(candidate);
        log(`candidate arrived before the remote description: buffered (${pending.length})`);
        return;
      }
      await addCandidate(candidate);
    }
  }

  async function flushPending() {
    const early = pending;
    pending = [];
    for (const candidate of early) await addCandidate(candidate);
    if (early.length) log(`added ${early.length} buffered candidate(s)`);
  }

  async function addCandidate(candidate) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (err) {
      // Candidates for an offer we ignored are expected to fail.
      if (!ignoreOffer) log(`addIceCandidate failed: ${err.message}`, 'error');
    }
  }

  return { start() {}, handle }; // start() is a no-op: negotiationneeded does it
}

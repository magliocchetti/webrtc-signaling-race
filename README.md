# webrtc-signaling-race

A minimal 1:1 WebRTC video call that reproduces a signaling race, and fixes it with
ordered message handling, ICE candidate buffering and perfect negotiation.

I hit this class of bug in production on a telemedicine video product. This repo is a
small, standalone reproduction I wrote afterwards: no frameworks, no build step, one
dependency (`ws`).

## The problem

Calls started intermittently. Sometimes the connection never completed and the screen
stayed on the loading preview; sometimes audio/video arrived late. It happened mostly
when one side joined from a phone or reloaded the page.

Signaling logs and client-side WebRTC events showed why: ICE candidates (and sometimes
the answer) arrived in a non-deterministic order relative to `setRemoteDescription()`.
Variable signaling latency widened that window.

If a candidate arrives before the remote description is set, `addIceCandidate()`
rejects (`InvalidStateError`), and naive code just drops it. If every candidate is
dropped on both sides, ICE has nothing to check and the call hangs in `new`/`checking`.
If only some are dropped, the call connects late or over a worse path.

## The fix

All of it is in [`public/negotiation.js`](public/negotiation.js), next to the naive version:

1. **One message at a time, in arrival order.** Incoming signaling messages go through a
   promise queue, so a candidate is never processed while a description is half applied.
2. **Buffer early candidates.** A candidate that arrives with no remote description yet is
   kept in a list and added right after `setRemoteDescription()` succeeds.
3. **Perfect negotiation.** Both peers negotiate on `negotiationneeded`. If offers collide,
   the impolite peer ignores the incoming offer and the polite peer rolls back and answers.
   The server assigns one polite and one impolite peer per room.
4. **Clean reset on rejoin.** When the other side leaves or refreshes, the old
   `RTCPeerConnection` is closed and a fresh one is created when they come back.

## Run it

```bash
npm install
npm start            # http://localhost:3000
```

Open the page in two tabs (or two devices on the same network). Both tabs need camera access.

| URL | What happens |
| --- | --- |
| `/?mode=naive` | Works, because the local socket keeps messages in order. |
| `/?mode=naive&delay=1500` | **The bug.** The call never connects; the log shows dropped candidates. |
| `/?mode=fixed&delay=1500` | Same conditions, connects. The log shows candidates buffered, then added. |

`delay` is a test knob: the server holds offers/answers addressed to that tab for the given
milliseconds while candidates go through at once. In the field the reordering came from
variable latency; here it is made deterministic so the bug reproduces every time.
Refresh either tab to test rejoining.

Both tabs should use the same `mode` and `delay`. Use `?room=name` to run separate calls.

## Live call quality

Under the state line the page shows numbers from `getStats()`, refreshed every second
([`public/stats.js`](public/stats.js)), and the log records **time to connect** and
**time to first remote frame**, which is what a viewer actually feels when joining:

- `rttMs`: round-trip time on the selected candidate pair, and `path` (host, srflx or relay on each side).
- `outKbps`: the bandwidth estimate for sending; `videoKbps`, `fps` and `resolution` for what arrives.
- `lossPct`, `jitterMs`: packet loss and jitter over the last second.
- `bufferMs`: how long frames waited in the jitter buffer, the receiver's share of glass-to-glass latency.
- `freezes`: video freezes seen by the receiver.

`summarize()` is a pure function of the stats report, so it is unit tested without a browser.

## Tests

```bash
npm test
```

- `test/negotiation.test.js` runs both versions against a fake `RTCPeerConnection`
  that rejects early candidates the way browsers do: the naive version loses them,
  the fixed one buffers them, keeps arrival order and resolves offer collisions.
- `test/server.test.js` starts the real server and checks room roles, relaying,
  and that the delay knob makes candidates overtake the description.
- `test/stats.test.js` checks the quality summary: path, RTT, bitrate, loss and jitter buffer delay.

## Files

- `server.js`: serves the page and relays JSON between the two peers of a room.
- `public/negotiation.js`: naive vs fixed signaling handling (the interesting part).
- `public/stats.js`: live call quality from `getStats()`.
- `public/app.js`: camera, WebSocket and `RTCPeerConnection` lifecycle.
- `public/index.html`: two videos, the connection state and a log.

## What I'd add in production

- **TURN** (e.g. coturn) for networks where STUN is not enough. This demo uses public STUN only.
- An **SFU** (mediasoup, LiveKit, Janus) for more than two participants, recording or
  server-side quality control.
- **ICE restart** on `connectionState === 'failed'` instead of waiting for a full rejoin.
- Authenticated signaling, room limits and timeouts for peers that vanish without closing
  the socket.
- Ship the same `getStats()` numbers to a metrics backend, with time to connect and time
  to first frame per session, to catch regressions like this one before users do.

## License

MIT

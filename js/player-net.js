// 手機端的連線：連到關主電腦、斷線自動重連。不處理畫面。
import { peerOptions, timing } from './config.js';
import { randomId } from './util.js';

/**
 * onStatus(status)：
 *   connecting 連線中 / online 已連上 / waiting 找不到關主 / blocked 直連失敗
 *   nonet 連不到配對伺服器 / replaced 已在另一個分頁開啟
 * onMessage(msg)：收到關主的訊息
 */
export function createPlayerNet({ room, pid, onStatus, onMessage }) {
  let peer = null;
  let conn = null;
  let online = false;
  let everOnline = false;
  let stopped = false;
  let lastSeen = 0;
  let startedAt = 0;
  let failures = 0;
  let rtt = null;
  let retryTimer = null;
  let limitTimer = null;

  function attempt() {
    clearTimeout(retryTimer);
    clearTimeout(limitTimer);
    retryTimer = null;
    discard();
    startedAt = Date.now();

    // 舊的連線可能晚點才回報事件，用 mine 判斷是不是目前這一次
    const mine = new Peer(`p${randomId(20)}`, peerOptions);
    peer = mine;
    const guard = (fn) => (...args) => { if (peer === mine) fn(...args); };

    limitTimer = setTimeout(guard(() => fail('nonet')), timing.signalTimeout);

    mine.on('open', guard(() => {
      if (conn) return;
      clearTimeout(limitTimer);
      // 連過就代表網路沒問題，這時連不到多半是關主頁剛關掉
      limitTimer = setTimeout(guard(() => fail(everOnline ? 'waiting' : 'blocked')), timing.directTimeout);
      conn = mine.connect(room, { reliable: true, serialization: 'json' });
      conn.on('open', guard(() => {
        clearTimeout(limitTimer);
        online = true;
        everOnline = true;
        failures = 0;
        lastSeen = Date.now();
        conn.send({ t: 'hello', pid });
        ping();
        onStatus('online');
      }));
      conn.on('data', guard(receive));
      conn.on('close', guard(() => fail('waiting')));
      conn.on('error', guard((e) => {
        if (!online) fail(e.type === 'negotiation-failed' && !everOnline ? 'blocked' : 'waiting');
      }));
    }));

    mine.on('error', guard((e) => {
      if (online) return; // 已經連上關主，配對伺服器的狀況不影響遊戲
      if (e.type === 'peer-unavailable') fail('waiting');
      else fail('nonet');
    }));
  }

  function receive(msg) {
    if (!msg || typeof msg !== 'object') return;
    lastSeen = Date.now();
    if (msg.t === 'pong') {
      rtt = lastSeen - msg.at;
      return onMessage({ t: 'rtt', rtt });
    }
    if (msg.t === 'replaced') {
      stopped = true;
      discard();
      return onStatus('replaced');
    }
    onMessage(msg);
  }

  function discard() {
    const old = peer;
    peer = null;
    conn = null;
    online = false;
    old?.destroy();
  }

  function fail(status) {
    if (stopped) return;
    const wasOnline = online;
    clearTimeout(limitTimer);
    discard();
    onStatus(navigator.onLine === false ? 'nonet' : status);
    failures = wasOnline ? 0 : failures + 1;
    const delay = Math.min(failures * 1000, timing.retryMax) + Math.random() * 500;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(attempt, delay);
  }

  function ping() {
    if (online) conn.send({ t: 'ping', at: Date.now(), rtt });
  }

  setInterval(() => {
    if (!online) return;
    if (Date.now() - lastSeen > timing.dead) fail('waiting');
    else ping();
  }, timing.ping);

  // 手機解鎖或切回網頁時，不等計時器，馬上檢查並重連
  function wake() {
    if (stopped || document.visibilityState !== 'visible') return;
    if (online) {
      if (Date.now() - lastSeen > timing.dead) fail('waiting');
      else ping();
    } else if (retryTimer || Date.now() - startedAt > 5000) {
      attempt();
    }
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);

  onStatus('connecting');
  attempt();

  return {
    // 斷線時直接丟掉，不暫存也不補送
    send(msg) {
      if (online && conn.open) conn.send(msg);
    },
  };
}

// 連按時第一下馬上送，之後最快每 0.2 秒送一次，最後一下一定會送出
export function createBuzzer(send) {
  let lastSent = 0;
  let timer = null;
  let pending = null;

  function flush() {
    timer = null;
    lastSent = Date.now();
    send({ t: 'buzz', round: pending });
  }

  return (round) => {
    pending = round;
    if (timer) return;
    const wait = lastSent + timing.buzz - Date.now();
    if (wait <= 0) flush();
    else timer = setTimeout(flush, wait);
  };
}

// 關主端的連線：等手機連進來、判斷誰離線、收送訊息。不處理遊戲規則。
import { peerOptions, timing } from './config.js';

/**
 * onStatus(status)：ready 可以加入 / taken 代碼還被占用 / offline 連不到配對伺服器
 * onHello(pid)：手機連上（第一次或重連）
 * onMessage(pid, msg)：收到已連上手機的訊息
 * onOffline(pid)：手機離線
 */
export function createHostNet({ room, onStatus, onHello, onMessage, onOffline }) {
  const links = new Map(); // 玩家編號 → { conn, lastSeen }
  let peer;
  let recoverTimer;

  function start() {
    peer = new Peer(room, peerOptions);
    peer.on('open', () => onStatus('ready'));
    peer.on('connection', accept);
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id') onStatus('taken');
      else if (!peer.open) onStatus('offline');
    });
    peer.on('disconnected', recover);
    peer.on('close', recover);
  }

  // 跟配對伺服器斷線時，已連上的手機不受影響，只是新玩家暫時加不進來
  function recover() {
    if (recoverTimer) return;
    recoverTimer = setTimeout(() => {
      recoverTimer = null;
      if (peer.destroyed) start();
      else if (peer.disconnected) {
        onStatus('offline');
        peer.reconnect();
      }
    }, 2000);
  }

  function accept(conn) {
    let pid = null;
    const isCurrent = () => pid !== null && links.get(pid)?.conn === conn;

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'hello' && pid === null) {
        if (typeof msg.pid !== 'string' || !/^[a-z0-9]{8,40}$/.test(msg.pid)) return conn.close();
        pid = msg.pid;
        const old = links.get(pid);
        links.set(pid, { conn, lastSeen: Date.now() });
        if (old) {
          // 同一支手機開了兩個分頁時，以新的為準
          if (old.conn.open) old.conn.send({ t: 'replaced' });
          setTimeout(() => old.conn.close(), 500);
        }
        onHello(pid);
        return;
      }

      if (!isCurrent()) return;
      links.get(pid).lastSeen = Date.now();
      if (msg.t === 'ping') conn.send({ t: 'pong', at: msg.at });
      onMessage(pid, msg);
    });
    conn.on('close', () => isCurrent() && drop(pid));
    conn.on('error', () => {});
  }

  function drop(pid) {
    const link = links.get(pid);
    links.delete(pid);
    link.conn.close();
    onOffline(pid);
  }

  setInterval(() => {
    const now = Date.now();
    for (const [pid, link] of links) {
      if (now - link.lastSeen > timing.dead) drop(pid);
    }
  }, 1000);

  start();

  return {
    send(pid, msg) {
      const conn = links.get(pid)?.conn;
      if (conn?.open) conn.send(msg);
    },
  };
}

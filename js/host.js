import { createApp, reactive, computed, ref } from '../lib/vue.esm-browser.prod.js';
import qrcode from '../lib/qrcode.js';
import { createHostNet } from './host-net.js';
import { timing } from './config.js';
import { randomId, load, save, remember, keepAwake } from './util.js';

const STATE_KEY = 'quiz.test.state';
const room = remember('quiz.room', () => `quiz-${randomId(12)}`);

// 會存檔的遊戲狀態。phase：idle 還沒開放 / counting 倒數中 / open 可以搶 / won 有人搶到
const game = reactive(Object.assign(
  { phase: 'idle', round: 0, winner: null, judged: null, players: [] },
  load(STATE_KEY),
));
// 重新整理時大家都斷線了，倒數或開放到一半的這一輪作廢，由關主重按一次
if (game.phase === 'counting' || game.phase === 'open') game.phase = 'idle';

// 不存檔的即時資料
const live = reactive({ online: {}, rtt: {}, received: 0, arrivals: [], count: 0, net: 'connecting' });

const store = () => save(STATE_KEY, game);
const find = (pid) => game.players.find((p) => p.pid === pid);
let openedAt = 0;
let countTimer = null;

// ---- 連線 ----
let net;
function push(pid) {
  const p = find(pid);
  net.send(pid, p
    ? { t: 'state', joined: true, round: game.round, name: p.name, score: p.score, wrong: p.wrong }
    : { t: 'state', joined: false });
}
const pushAll = () => Object.keys(live.online).forEach(push);

function startNet() {
  net = createHostNet({
    room,
    onStatus: (s) => { live.net = s; },
    onHello(pid) {
      live.online[pid] = true;
      push(pid);
    },
    onOffline(pid) {
      delete live.online[pid];
      delete live.rtt[pid];
    },
    onMessage(pid, msg) {
      if (msg.t === 'buzz') buzz(pid, msg.round);
      else if (msg.t === 'join') join(pid, msg.name);
      else if (msg.t === 'ping' && Number.isFinite(msg.rtt)) live.rtt[pid] = msg.rtt;
    },
  });
}

// ---- 規則 ----
function join(pid, rawName) {
  if (find(pid)) return push(pid);
  const name = String(rawName ?? '').replace(/\s+/g, '');
  const length = [...name].length;
  if (length < 1 || length > 8) return net.send(pid, { t: 'refused', reason: '名字請輸入 1 到 8 個字' });
  if (game.players.some((p) => p.name === name)) {
    return net.send(pid, { t: 'refused', reason: '這個名字已經有人用了，請換一個' });
  }
  game.players.push({ pid, name, score: 0, wrong: false });
  store();
  push(pid);
}

function buzz(pid, round) {
  live.received++;
  const p = find(pid);
  if (!p || p.wrong || round !== game.round) return;
  if (game.phase !== 'open' && game.phase !== 'won') return;
  // 測試用：記下這一輪每個人第一次搶答到達的時間
  if (openedAt && !live.arrivals.some((a) => a.pid === pid)) {
    live.arrivals.push({ pid, name: p.name, ms: Math.round(performance.now() - openedAt) });
  }
  if (game.phase !== 'open') return;
  game.phase = 'won';
  game.winner = pid;
  game.judged = null;
  store();
}

function ready() {
  game.phase = 'counting';
  game.winner = null;
  game.judged = null;
  game.round++;
  live.received = 0;
  live.arrivals = [];
  live.count = timing.countdown;
  openedAt = 0;
  store();
  pushAll();
  countTimer = setInterval(() => {
    if (--live.count > 0) return;
    clearInterval(countTimer);
    game.phase = 'open';
    openedAt = performance.now();
  }, 1000);
}

function judge(correct) {
  const p = find(game.winner);
  if (correct) p.score++;
  else p.wrong = true;
  game.judged = correct;
  store();
  push(p.pid);
}

function clearWinner() {
  game.phase = 'idle';
  game.winner = null;
  game.judged = null;
  store();
}

function next() {
  clearInterval(countTimer);
  game.players.forEach((p) => { p.wrong = false; });
  clearWinner();
  pushAll();
}

function reset() {
  if (!confirm('要清除所有玩家和分數，重新測試嗎？')) return;
  clearInterval(countTimer);
  game.players = [];
  clearWinner();
  pushAll();
}

// ---- 畫面 ----
const link = new URL(`./?room=${room}&openExternalBrowser=1`, location.href).href;
const simLink = `test-players.html?room=${room}`;
const qr = qrcode(0, 'M');
qr.addData(link);
qr.make();

const duplicate = ref(false);

createApp({
  setup() {
    const rows = computed(() => game.players
      .map((p) => ({ ...p, online: !!live.online[p.pid], rtt: live.rtt[p.pid] }))
      .sort((a, b) => b.score - a.score));
    return {
      game, live, rows, link, simLink, duplicate,
      qrSvg: qr.createSvgTag({ scalable: true, margin: 3 }),
      onlineCount: computed(() => rows.value.filter((p) => p.online).length),
      winnerName: computed(() => find(game.winner)?.name),
      netText: computed(() => ({
        connecting: '正在連接配對伺服器…',
        ready: '可以加入',
        taken: '房間代碼還沒釋放，正在重試，最久大約等一分鐘',
        offline: '連不到配對伺服器，正在重試。已加入的人不受影響',
      })[live.net]),
      ready, judge, clearWinner, next, reset,
    };
  },
}).mount('#app');

function begin() {
  startNet();
  keepAwake();
  window.addEventListener('beforeunload', (e) => {
    if (game.players.length) e.preventDefault();
  });
}

// 同一台電腦只能有一個關主頁，不然兩頁會搶同一個房間代碼
if (navigator.locks) {
  navigator.locks.request('quiz.host', { ifAvailable: true }, (lock) => {
    if (!lock) {
      duplicate.value = true;
      return;
    }
    begin();
    return new Promise(() => {}); // 一直占住，直到這個分頁關閉
  });
} else {
  begin();
}

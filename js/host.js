import { createApp, reactive, ref, computed, watch, watchEffect, nextTick } from '../lib/vue.esm-browser.prod.js';
import { createHostNet } from './host-net.js';
import { loadFolders, loadQuiz, loadMedia, answerText } from './quiz-file.js';
import * as G from './game.js';
import { Stage } from './stage.js';
import { playerPage, timing } from './config.js';
import { randomId, load, save, remove, remember, keepAwake } from './util.js';

const room = remember('quiz.room', () => `quiz-${randomId(12)}`);
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const link = new URL(`?room=${room}&openExternalBrowser=1`, isLocal ? playerPage : new URL('./', location.href)).href;
const gameKey = (folder) => `quiz.game.${folder}`;

// page：list 場次清單 / loading 載入中 / preview 檢查題目 / game 進行中
const ui = reactive({
  page: 'list', duplicate: false, sessions: null, listError: '',
  folder: '', progress: '', errors: [], warnings: [], quiz: null, managing: false,
});
const S = reactive({ game: null, files: {} });
const live = reactive({ online: {}, rtt: {}, net: 'connecting', count: 0 });
const media = reactive({ slot: 'question', action: 'pause', seq: 0, playing: false });
const screen = reactive({ on: false, lastSeen: 0 });

// ---------- 確認視窗 ----------
// 不用瀏覽器內建的 confirm，因為它會讓整頁停住，手機會以為關主斷線
const dialog = reactive({ text: '', ok: '' });
let answerDialog = null;
function ask(text, ok) {
  Object.assign(dialog, { text, ok });
  document.getElementById('ask').showModal();
  return new Promise((resolve) => { answerDialog = resolve; });
}
function closeDialog(result) {
  document.getElementById('ask').close();
  document.activeElement?.blur(); // 不然剛按過的按鈕會留著黃框，像是要再按一次
  answerDialog?.(result);
  answerDialog = null;
}

// ---------- 連線 ----------
let net;
let helloCount = 0;
const lastSent = new Map();

function stateFor(pid) {
  const g = S.game;
  if (!g) return { t: 'state', stage: 'closed', joined: false };
  const ended = g.step === 'result';
  const base = { t: 'state', stage: ended ? 'result' : 'play', round: g.round, joined: false };
  const p = G.byDevice(g, pid);
  if (!p || p.left) return base;
  const row = ranks.value.find((r) => r.id === p.id);
  return {
    ...base,
    joined: true,
    name: p.name,
    score: row.score,
    rank: ended ? row.rank : null,
    label: g.step === 'question' ? G.question(g).label : g.step === 'type' ? G.question(g).type : '等待遊戲開始',
    wrong: g.step === 'question' && G.record(g).wrong.includes(p.id),
  };
}

function startNet() {
  net = createHostNet({
    room,
    onStatus: (s) => { live.net = s; },
    onHello(pid) {
      lastSent.delete(pid);
      live.online[pid] = ++helloCount;
    },
    onOffline(pid) {
      delete live.online[pid];
      delete live.rtt[pid];
    },
    onMessage(pid, msg) {
      const g = S.game;
      if (msg.t === 'ping') {
        if (Number.isFinite(msg.rtt)) live.rtt[pid] = msg.rtt;
      } else if (!g) {
        // 還沒開放加入，其他訊息都不處理
      } else if (msg.t === 'buzz') {
        if (G.buzz(g, pid, msg.round)) command('pause');
      } else if (msg.t === 'join' && g.step !== 'result') {
        const reason = G.join(g, pid, msg.name);
        if (reason) net.send(pid, { t: 'refused', reason });
      } else if (msg.t === 'leave') {
        const p = G.byDevice(g, pid);
        if (p) p.left = true;
      }
    },
  });
  // 遊戲狀態一有變動，就把各自的狀態送給手機；內容沒變的不重送
  watchEffect(() => {
    for (const [pid] of Object.entries(live.online)) {
      const text = JSON.stringify(stateFor(pid));
      if (lastSent.get(pid) === text) continue;
      lastSent.set(pid, text);
      net.send(pid, JSON.parse(text));
    }
  });
}

// ---------- 場次 ----------
async function showList() {
  ui.page = 'list';
  ui.sessions = null;
  ui.listError = '';
  try {
    const folders = await loadFolders();
    ui.sessions = await Promise.all(folders.map(async (folder) => {
      const saved = load(gameKey(folder));
      const status = !saved ? 'new' : saved.step === 'result' ? 'ended' : 'playing';
      if (saved) return { folder, status, title: saved.quiz.title, total: saved.quiz.questions.length };
      try {
        const { quiz } = await loadQuiz(folder);
        return { folder, status, title: quiz.title || folder, total: quiz.questions.length };
      } catch (e) {
        return { folder, status, title: folder, error: e.message };
      }
    }));
  } catch (e) {
    ui.listError = e.message;
  }
}

async function openSession(folder) {
  Object.assign(ui, { page: 'loading', folder, progress: '正在讀取題目', errors: [], warnings: [], quiz: null });
  Object.values(S.files).forEach((f) => URL.revokeObjectURL(f.url));
  S.files = {};
  const saved = load(gameKey(folder));
  try {
    // 已經開始的場次用當時存下的題目，之後改 Excel 不影響
    const loaded = saved ? { quiz: saved.quiz, errors: [], warnings: [] } : await loadQuiz(folder);
    const result = await loadMedia(loaded.quiz, (done, total) => {
      ui.progress = total ? `正在載入圖片和影音 ${done} / ${total}` : '正在讀取題目';
    });
    S.files = result.files;
    ui.quiz = loaded.quiz;
    ui.errors = [...loaded.errors, ...result.errors];
    ui.warnings = loaded.warnings;
  } catch (e) {
    ui.errors = [e.message];
  }
  if (saved && !ui.errors.length) resume(saved);
  else ui.page = 'preview';
}

function resume(saved) {
  // 倒數或開放到一半時關掉頁面，要由關主重新按「準備搶答」
  saved.buzz = 'idle';
  enter(saved);
}

function enter(game) {
  S.game = game;
  save('quiz.current', game.quiz.folder);
  resetMedia();
  ui.page = 'game';
}

const hasSaved = computed(() => ui.page === 'preview' && !!load(gameKey(ui.folder)));
const openJoin = () => enter(G.newGame(ui.quiz));
const resumeAnyway = () => resume(load(gameKey(ui.folder)));

async function restart(folder) {
  if (!await ask('重新開始會清除這一場的玩家和分數，確定嗎？', '清除並重新開始')) return;
  remove(gameKey(folder));
  openSession(folder);
}

async function backToList() {
  if (S.game && S.game.step !== 'result'
    && !await ask('遊戲還沒結束。進度會保留，之後按「繼續」就能接著玩。要回到場次清單嗎？', '回場次清單')) return;
  stopCountdown();
  resetMedia();
  S.game = null;
  ui.managing = false;
  remove('quiz.current');
  showList();
}

watch(() => S.game, (g) => { if (g) save(gameKey(g.quiz.folder), g); }, { deep: true });

// ---------- 影音 ----------
const answerFile = (q) => {
  if (q.answerFile) return q.answerFile;
  return S.files[q.file]?.kind === 'audio' ? q.file : ''; // 音樂題沒放答案檔，公布時重播題目
};
function command(action, slot = media.slot) {
  Object.assign(media, { slot, action, seq: media.seq + 1 });
}
function resetMedia() {
  Object.assign(media, { slot: 'question', action: 'pause', seq: media.seq + 1, playing: false });
}
function onMedia(event) {
  media.playing = event.playing;
  channel.postMessage({ from: 'host', sync: { ...event, at: Date.now() } }); // 大電視的影片跟著走
}
const toggleMedia = (slot) => command(media.slot === slot && media.playing ? 'pause' : 'play', slot);

// ---------- 進行 ----------
let countTimer = null;
function stopCountdown() {
  clearInterval(countTimer);
  if (S.game) S.game.buzz = 'idle';
}

function ready() {
  const g = S.game;
  g.round = randomId(8); // 換新的一輪，之前還在路上的搶答全部作廢
  g.buzz = 'counting';
  live.count = timing.countdown;
  clearInterval(countTimer);
  countTimer = setInterval(() => {
    if (--live.count > 0) return;
    clearInterval(countTimer);
    g.buzz = 'open';
  }, 1000);
}

async function reveal() {
  const r = G.record(S.game);
  if (r.judged !== true && !await ask('還沒有人答對，公布答案後這題就不能再搶。要公布嗎？', '公布答案')) return;
  if (G.isPending(S.game)) return; // 確認視窗開著的時候剛好有人搶到
  stopCountdown();
  command('pause');
  G.record(S.game).revealed = true;
  if (S.files[G.question(S.game).answerFile]?.kind === 'image') media.slot = 'answer';
}

async function redo() {
  if (!await ask('這題的搶答結果和分數會收回，答錯的人也可以再搶。要重來嗎？', '本題重來')) return;
  stopCountdown();
  resetMedia();
  G.resetQuestion(S.game);
}

function goto(step, index = S.game.index) {
  resetMedia();
  Object.assign(S.game, { step, index });
}

const nextType = () => G.question(S.game).type !== S.game.quiz.questions[S.game.index + 1]?.type;
const isLast = () => S.game.index === S.game.quiz.questions.length - 1;

function next() {
  const g = S.game;
  if (g.step === 'lobby') goto('rules');
  else if (g.step === 'rules') goto('type', 0);
  else if (g.step === 'type') goto('question');
  else if (isLast()) finish();
  else {
    stopCountdown();
    G.closeQuestion(g);
    goto(nextType() ? 'type' : 'question', g.index + 1);
  }
}

function prev() {
  const g = S.game;
  if (g.step === 'rules') goto('lobby');
  else if (g.index > 0) {
    stopCountdown();
    goto('question', g.index - 1);
  } else goto('rules');
}

async function finish() {
  if (!await ask('要結束遊戲並公布名次嗎？公布後還可以返回遊戲。', '結束遊戲')) return;
  stopCountdown();
  if (S.game.step === 'question') G.closeQuestion(S.game);
  S.game.returnTo = S.game.step;
  goto('result');
}

async function removePlayer(row) {
  if (!await ask(`要移除「${row.name}」嗎？這位玩家的分數會清除，再加入時從 0 分開始。`, '移除')) return;
  const p = G.byId(S.game, row.id);
  // 正在等他回答時移除，就當作清空搶答者
  if (S.game.step === 'question' && G.isPending(S.game) && G.record(S.game).winner === p.id) G.clearWinner(S.game);
  p.removed = true;
  net.send(p.pid, { t: 'removed' });
}

// ---------- 給大家看的內容 ----------
const ranks = computed(() => (S.game ? G.ranking(S.game) : []));
const isOnline = (row) => !row.left && !!live.online[row.pid];

const view = computed(() => {
  const g = S.game;
  if (!g) return { step: 'idle' };
  const rows = ranks.value.map((r) => ({ id: r.id, name: r.name, left: r.left, score: r.score, rank: r.rank, online: isOnline(r) }));
  const v = {
    step: g.step,
    title: g.quiz.title,
    rules: g.quiz.rules,
    link,
    ranks: rows,
    players: G.activePlayers(g).map((p) => rows.find((r) => r.id === p.id)),
    onlineCount: rows.filter((r) => r.online).length,
    media: { seq: media.seq },
  };
  if (g.step === 'type') v.type = g.quiz.types.find((t) => t.name === G.question(g).type);
  if (g.step !== 'question') return v;

  const q = G.question(g);
  const r = G.record(g);
  const file = S.files[media.slot === 'answer' ? answerFile(q) : q.file];
  v.media = { seq: media.seq, action: media.action, playing: media.playing, url: file?.url, kind: file?.kind };
  v.question = {
    label: q.label,
    no: g.index + 1,
    total: g.quiz.questions.length,
    text: q.text,
    note: q.note,
    mode: q.mode,
    options: q.mode === '是非' ? [{ key: '○', text: '' }, { key: '✕', text: '' }] : q.options,
  };
  if (r.revealed) v.answer = { key: q.answer, text: answerText(q) };
  v.buzz = {
    state: r.winner ? { null: 'pending', true: 'right', false: 'wrong' }[r.judged]
      : g.buzz !== 'idle' ? g.buzz : r.vacant ? 'vacant' : 'idle',
    count: live.count,
    winner: r.winner && G.byId(g, r.winner).name,
    wrong: r.wrong.filter((id) => id !== r.winner).map((id) => G.byId(g, id).name),
  };
  return v;
});

// ---------- 大電視 ----------
const channel = new BroadcastChannel('quiz.screen');
const viewText = computed(() => JSON.stringify(view.value));
const sendView = () => channel.postMessage({ from: 'host', view: JSON.parse(viewText.value) });

function connectScreen() {
  channel.onmessage = ({ data }) => {
    if (data.from !== 'screen') return;
    if (data.bye) {
      screen.on = false;
      return;
    }
    screen.lastSeen = Date.now();
    if (data.hello || !screen.on) sendView();
    screen.on = true;
  };
  watch(viewText, sendView);
  setInterval(() => {
    if (screen.on && Date.now() - screen.lastSeen > 5000) screen.on = false;
    channel.postMessage({ from: 'host' }); // 讓大電視知道關主頁還開著
  }, 1000);
}
const openScreen = () => window.open('screen.html', 'quiz-screen', 'popup,width=1280,height=720');

// ---------- 畫面 ----------
createApp({
  components: { Stage },
  setup() {
    const can = computed(() => {
      const g = S.game;
      if (g?.step !== 'question') return {};
      const q = G.question(g);
      const r = G.record(g);
      const pending = G.isPending(g);
      const playable = (name) => ['audio', 'video'].includes(S.files[name]?.kind);
      const hasRival = G.activePlayers(g).some((p) => !p.left && !r.wrong.includes(p.id));
      return {
        ready: g.buzz === 'idle' && !r.winner && !r.revealed && hasRival,
        judge: pending,
        rejudge: r.winner !== null && r.judged !== null,
        clear: r.winner !== null && r.judged !== true,
        reveal: !r.revealed && !pending,
        playQuestion: playable(q.file),
        playAnswer: r.revealed && playable(answerFile(q)),
        move: !pending,
        done: g.buzz === 'idle' && (r.revealed || r.judged === true || (!r.winner && !hasRival)), // 這題沒有別的要做，提示按下一題
      };
    });
    // 只有關主看得到的提示
    const hint = computed(() => {
      const g = S.game;
      if (!g || g.step !== 'question') return '';
      const r = G.record(g);
      if (!G.activePlayers(g).length) return '還沒有玩家加入';
      if (r.winner && r.judged === false) return '按「清空搶答者」，再按「準備搶答」，讓其他人搶';
      if (!r.winner && !r.revealed && r.wrong.length && !can.value.ready && g.buzz === 'idle') return '大家都答錯了，可以公布答案或直接下一題';
      return '';
    });
    const netText = computed(() => ({
      connecting: '正在連接配對伺服器',
      ready: '手機可以加入',
      taken: '房間代碼還沒釋放，正在重試，最久大約等一分鐘',
      offline: '連不到配對伺服器，正在重試。已加入的人不受影響',
    })[live.net]);
    // 按鈕旁只留一則訊息，最要緊的優先，按鈕才不會被擠得移動位置
    const status = computed(() => {
      if (live.net !== 'ready') return { text: netText.value };
      if (hint.value) return { text: hint.value };
      return { text: netText.value, kind: 'ready' };
    });
    return {
      ui, S, live, media, screen, dialog, isLocal, view, ranks, can, netText, status, hasSaved, isOnline, answerText,
      simLink: `test-players.html?room=${room}`,
      nextText: computed(() => {
        const g = S.game;
        if (!g) return '';
        if (g.step === 'lobby') return '遊戲說明';
        if (g.step === 'rules') return '開始遊戲';
        if (g.step === 'type') return '顯示題目';
        return isLast() ? '結束遊戲' : nextType() ? '下一類' : '下一題';
      }),
      statusText: { new: '未開始', playing: '進行中', ended: '已結束' },
      showList, openSession, openJoin, resumeAnyway, restart, backToList,
      ready, reveal, redo, next, prev, finish, goto, removePlayer, openScreen, onMedia, toggleMedia,
      replay: () => command('restart'),
      backToGame: () => goto(S.game.returnTo),
      judge: (correct) => G.judge(S.game, correct),
      rejudge: () => G.judge(S.game, !G.record(S.game).judged),
      clearWinner: () => G.clearWinner(S.game),
      adjust: (row, n) => { G.byId(S.game, row.id).adjust += n; },
      closeDialog,
      async manage() {
        ui.managing = true;
        await nextTick();
        document.getElementById('manage').showModal();
      },
    };
  },
}).mount('#app');

function begin() {
  startNet();
  connectScreen();
  keepAwake();
  const current = load('quiz.current');
  if (current && load(gameKey(current))) openSession(current);
  else showList();
  window.addEventListener('beforeunload', (e) => {
    if (S.game && S.game.step !== 'result') e.preventDefault();
  });
}

// 同一台電腦只能有一個關主頁，不然兩頁會搶同一個房間代碼
if (navigator.locks) {
  navigator.locks.request('quiz.host', { ifAvailable: true }, (lock) => {
    if (!lock) {
      ui.duplicate = true;
      return;
    }
    begin();
    return new Promise(() => {}); // 一直占住，直到這個分頁關閉
  });
} else {
  begin();
}

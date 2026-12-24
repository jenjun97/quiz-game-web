// 測試用：在一個分頁裡模擬多位玩家。活動當天用不到。
import { createApp, reactive, ref, computed } from '../lib/vue.esm-browser.prod.js';
import { createPlayerNet, createBuzzer } from './player-net.js';
import { randomId } from './util.js';

const params = new URLSearchParams(location.search);
const room = params.get('room');
const total = Math.min(Number(params.get('n')) || 12, 30);
const mashing = ref(false);
const bots = reactive([]);

function addBot(n) {
  const bot = reactive({ name: `模擬${n}`, status: 'connecting', joined: false, score: 0, round: '' });
  bots.push(bot);
  const net = createPlayerNet({
    room,
    pid: randomId(20),
    onStatus: (s) => { bot.status = s; },
    onMessage(msg) {
      if (msg.t !== 'state') return;
      Object.assign(bot, msg);
      if (!msg.joined && msg.stage === 'play') net.send({ t: 'join', name: bot.name });
    },
  });
  bot.buzz = createBuzzer((msg) => net.send(msg));
}

if (room) {
  // 分批加入，間隔 0.3 秒，接近真人陸續掃碼
  for (let i = 0; i < total; i++) setTimeout(addBot, i * 300, i + 1);
}

// 分頁在背景時一般計時器會變慢，所以用 Worker 計時，每人每秒按約 10 下
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 20)'])));
ticker.onmessage = () => {
  if (!mashing.value) return;
  for (const bot of bots) if (bot.joined && Math.random() < 0.2) bot.buzz(bot.round);
};

createApp({
  setup: () => ({
    room, total, bots, mashing,
    onlineCount: computed(() => bots.filter((b) => b.status === 'online' && b.joined).length),
  }),
}).mount('#app');

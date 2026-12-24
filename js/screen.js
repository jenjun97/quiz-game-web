// 大電視畫面：只顯示關主頁送來的內容，並負責播放影音。
import { createApp, ref } from '../lib/vue.esm-browser.prod.js';
import { Stage } from './stage.js';
import { keepAwake } from './util.js';

const view = ref({ step: 'idle' });
const unlocked = ref(false); // 瀏覽器規定要先點過畫面，才能播放有聲音的影音
const lost = ref(false);
let lastHost = Date.now();

const channel = new BroadcastChannel('quiz.screen');
const report = (data) => channel.postMessage({ from: 'screen', ...data });

channel.onmessage = ({ data }) => {
  if (data.from !== 'host') return;
  lastHost = Date.now();
  lost.value = false;
  if (data.view) view.value = data.view;
};
report({ hello: true });
setInterval(() => {
  report({ alive: true, unlocked: unlocked.value });
  lost.value = Date.now() - lastHost > 5000;
}, 1000);
window.addEventListener('pagehide', () => report({ bye: true }));

createApp({
  components: { Stage },
  setup: () => ({
    view, unlocked, lost,
    onMedia: (event) => {
      if (event.blocked) unlocked.value = false;
      report({ media: event });
    },
    start() {
      unlocked.value = true;
      keepAwake();
      report({ alive: true, unlocked: true });
      document.documentElement.requestFullscreen?.().catch(() => {});
    },
  }),
}).mount('#app');

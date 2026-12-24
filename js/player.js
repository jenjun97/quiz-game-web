import { createApp, reactive, ref, computed } from '../lib/vue.esm-browser.prod.js';
import { createPlayerNet, createBuzzer } from './player-net.js';
import { randomId, load, save, remember, keepAwake } from './util.js';

const room = new URLSearchParams(location.search).get('room');
const pid = remember('quiz.pid', () => randomId(20));

const status = ref(room ? 'connecting' : 'noroom');
const me = reactive({ known: false, joined: false, name: '', score: 0, wrong: false, round: 0 });
const input = ref(load('quiz.name', ''));
const error = ref('');
const rtt = ref(null);
const pressed = ref(false);

let net = { send() {} };
if (room) {
  net = createPlayerNet({
    room,
    pid,
    onStatus: (s) => {
      status.value = s;
      if (s !== 'online') rtt.value = null;
    },
    onMessage(msg) {
      if (msg.t === 'rtt') rtt.value = msg.rtt;
      else if (msg.t === 'refused') error.value = msg.reason;
      else if (msg.t === 'state') {
        if (msg.joined && !me.joined) {
          save('quiz.name', msg.name);
          input.value = msg.name;
        }
        Object.assign(me, msg, { known: true });
      }
    },
  });
}

const buzz = createBuzzer((msg) => net.send(msg));

createApp({
  setup() {
    return {
      status, me, input, error, rtt, pressed,
      statusText: computed(() => ({
        noroom: '請掃描關主畫面上的 QR code 加入',
        connecting: '正在連線…',
        waiting: '等待關主連線',
        blocked: '連不到關主的電腦，請改連現場的 Wi-Fi',
        nonet: '手機目前連不上網路，正在重試',
        replaced: '這個遊戲已經在另一個分頁開啟',
      })[status.value]),
      join() {
        error.value = '';
        keepAwake();
        net.send({ t: 'join', name: input.value });
      },
      press() {
        pressed.value = true;
        navigator.vibrate?.(30);
        buzz(me.round);
      },
      release() { pressed.value = false; },
    };
  },
}).mount('#app');
if (room) keepAwake();

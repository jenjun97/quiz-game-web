// 給大家看的畫面。關主頁和大電視共用，內容全部由 view 決定，view 裡不會有還沒公布的答案。
import qrcode from '../lib/qrcode.js';

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 3 });
}

export const Stage = {
  props: {
    view: { type: Object, required: true },
    sound: { type: Boolean, default: true }, // 聲音由這個畫面播出（關主頁）
    sync: { type: Object, default: null },   // 大電視用：關主頁目前播到哪裡
  },
  emits: ['media'],
  computed: {
    qr() { return this.view.link ? qrSvg(this.view.link) : ''; },
    media() { return this.view.media; },
    podium() { return this.view.ranks.filter((r) => r.rank <= 3); },
    others() { return this.view.ranks.filter((r) => r.rank > 3); },
  },
  watch: {
    // 關主每按一次播放或暫停，seq 就會改變
    'view.media.seq': { handler() { this.apply(); }, flush: 'post' },
    sync: { handler() { this.follow(); }, flush: 'post' },
  },
  methods: {
    async apply() {
      const player = this.$refs.player;
      if (!player || !this.sound) return;
      if (this.media.action === 'pause') return player.pause();
      if (this.media.action === 'restart') player.currentTime = 0;
      await player.play().catch(() => {}); // 還沒開始播就被暫停或換題，不算錯誤
    },
    report() {
      const player = this.$refs.player;
      if (player && this.sound) this.$emit('media', { playing: !player.paused && !player.ended, time: player.currentTime });
    },
    // 大電視只播無聲的影片，跟著關主頁的進度。差一點就調快慢，差很多才直接跳過去
    follow() {
      const player = this.$refs.player;
      if (!player || this.sound || !this.sync) return;
      const { playing, time, at } = this.sync;
      const behind = time + (playing ? (Date.now() - at) / 1000 : 0) - player.currentTime;
      if (Math.abs(behind) > (playing ? 0.5 : 0.1)) player.currentTime += behind;
      player.playbackRate = playing && Math.abs(behind) > 0.04 && Math.abs(behind) <= 0.5 ? 1 + Math.sign(behind) * 0.1 : 1;
      if (!playing) player.pause();
      else if (player.paused && !player.ended) player.play().catch(() => {});
    },
  },
  template: `
<div class="stage">
  <section v-if="view.step === 'idle'" class="s-idle">
    <h1>搶答遊戲</h1>
    <p>等待關主選擇場次</p>
  </section>

  <section v-else-if="view.step === 'lobby'" class="s-lobby">
    <div class="qr" v-html="qr"></div>
    <div class="s-lobby-side">
      <h1>{{ view.title }}</h1>
      <p class="s-lead">用手機掃 QR code，輸入名字加入</p>
      <p class="s-count">已加入 <b>{{ view.players.length }}</b> 人</p>
      <ul class="s-names">
        <li v-for="p in view.players" :key="p.id" :class="{ away: !p.online }">{{ p.name }}<small v-if="p.left">已離開</small></li>
      </ul>
    </div>
  </section>

  <section v-else-if="view.step === 'rules'" class="s-rules">
    <div>
      <p class="s-lead">{{ view.title }}</p>
      <h1>遊戲說明</h1>
      <ol><li v-for="(rule, i) in view.rules" :key="i">{{ rule }}</li></ol>
    </div>
    <aside>
      <div class="qr" v-html="qr"></div>
      <p>已加入 <b>{{ view.players.length }}</b> 人</p>
    </aside>
  </section>

  <section v-else-if="view.step === 'type'" class="s-type">
    <h1>{{ view.type.name }}</h1>
    <p v-if="view.type.subtitle">{{ view.type.subtitle }}</p>
    <div class="qr s-corner" v-html="qr"></div>
  </section>

  <section v-else-if="view.step === 'question'" class="s-question">
    <header>
      <b class="s-label">{{ view.question.label }}</b>
      <span>{{ view.question.no }} / {{ view.question.total }} 題</span>
      <span>線上 {{ view.onlineCount }} 人</span>
    </header>

    <div class="s-body">
      <h1 :class="{ long: view.question.text.length > 36, longer: view.question.text.length > 90 }">{{ view.question.text }}</h1>
      <p v-if="view.question.note" class="s-note">{{ view.question.note }}</p>
      <div class="s-main" :class="{ split: ['image', 'video'].includes(media.kind) && (view.question.options.length || view.answer) }">
        <div v-if="media.url" class="s-media" :class="media.kind">
          <img v-if="media.kind === 'image'" :src="media.url" :key="media.url" alt="">
          <video v-else-if="media.kind === 'video'" ref="player" :src="media.url" :key="media.url" :muted="!sound" playsinline preload="auto"
            @play="report" @pause="report" @ended="report" @timeupdate="report"></video>
          <audio v-else-if="sound" ref="player" :src="media.url" :key="media.url" preload="auto"
            @play="report" @pause="report" @ended="report"></audio>
          <div v-if="media.kind === 'audio'" class="s-sound" :class="{ playing: media.playing }">
            <i v-for="n in 5" :key="n"></i>
            <span>音樂{{ media.playing ? '播放中' : '' }}</span>
          </div>
        </div>
        <div v-if="view.question.options.length || view.answer" class="s-choices">
          <ul v-if="view.question.options.length" class="s-options" :class="{ yesno: view.question.mode === '是非' }">
            <li v-for="o in view.question.options" :key="o.key"
              :class="{ right: view.answer && view.answer.key === o.key, dim: view.answer && view.answer.key !== o.key }">
              <b>{{ o.key }}</b> <span>{{ o.text }}</span>
            </li>
          </ul>
          <p v-if="view.answer" class="s-answer">答案 <b>{{ view.answer.text || '請聽關主說明' }}</b></p>
        </div>
      </div>
    </div>

    <div class="s-buzz" :class="view.buzz.state" aria-live="polite">
      <strong v-if="view.buzz.state === 'counting'">{{ view.buzz.count }}</strong>
      <strong v-else-if="view.buzz.state === 'open'">請搶答</strong>
      <template v-else-if="view.buzz.winner">
        <strong>{{ view.buzz.winner }}</strong>
        <span>{{ { pending: '搶到了，請回答', right: '答對，加 1 分', wrong: '答錯了' }[view.buzz.state] }}</span>
      </template>
      <span v-else>{{ view.buzz.state === 'vacant' ? '這題從缺' : view.answer ? '這題結束' : '還沒開放搶答' }}</span>
      <em v-if="view.buzz.wrong.length">已答錯：{{ view.buzz.wrong.join('、') }}</em>
    </div>

    <aside class="s-side">
      <h2>得分排名</h2>
      <ol>
        <li v-for="r in view.ranks.slice(0, 8)" :key="r.id" :class="{ away: !r.online }">
          <span>{{ r.rank }}</span><span class="who">{{ r.name }}<small v-if="r.left">已離開</small></span><b>{{ r.score }}</b>
        </li>
      </ol>
      <div class="qr" v-html="qr"></div>
    </aside>
  </section>

  <section v-else-if="view.step === 'result'" class="s-result">
    <p class="s-lead">{{ view.title }}</p>
    <h1>最後名次</h1>
    <ol class="s-podium" :class="{ many: podium.length > 5 }">
      <li v-for="r in podium" :key="r.id" :class="'r' + r.rank">
        <span>第 {{ r.rank }} 名</span><strong>{{ r.name }}</strong><b>{{ r.score }} 分</b>
      </li>
    </ol>
    <ol v-if="others.length" class="s-others">
      <li v-for="r in others" :key="r.id"><span>{{ r.rank }}</span><span class="who">{{ r.name }}</span><b>{{ r.score }}</b></li>
    </ol>
  </section>

  <!-- 倒數蓋住整個畫面；「請搶答」顯示一下就淡出，露出題目。下方的狀態列已會唸出來，這裡不重複 -->
  <template v-if="view.step === 'question'">
    <div v-if="view.buzz.state === 'counting'" class="s-cover" aria-hidden="true"><b :key="view.buzz.count">{{ view.buzz.count }}</b></div>
    <div v-else-if="view.buzz.state === 'open'" class="s-cover go" aria-hidden="true"><b>請搶答</b></div>
  </template>
</div>`,
};

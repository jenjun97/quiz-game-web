// 遊戲規則：玩家、判分、排名。只處理資料，不碰畫面和連線。
import { randomId } from './util.js';

const newRecord = () => ({ winner: null, judged: null, wrong: [], revealed: false, vacant: false });

/**
 * step：lobby 報到 / rules 說明 / type 類型頁 / question 出題 / result 名次
 * buzz：idle 還沒開放 / counting 倒數中 / open 可以搶
 * records：每題的結果。winner 搶到的人，judged 判定（null 還沒判），wrong 答錯的人，vacant 從缺
 */
export function newGame(quiz) {
  return {
    quiz,
    step: 'lobby',
    index: 0,
    buzz: 'idle',
    round: randomId(8),
    players: [],
    records: quiz.questions.map(newRecord),
  };
}

export const question = (game) => game.quiz.questions[game.index];
export const record = (game) => game.records[game.index];
export const activePlayers = (game) => game.players.filter((p) => !p.removed);
export const byDevice = (game, pid) => game.players.find((p) => p.pid === pid && !p.removed);
export const byId = (game, id) => game.players.find((p) => p.id === id);

export const isPending = (game) => record(game).winner !== null && record(game).judged === null;

export function score(game, player) {
  return player.adjust + game.records.filter((r) => r.judged === true && r.winner === player.id).length;
}

// 同分同名次：1、1、3
export function ranking(game) {
  const rows = activePlayers(game)
    .map((p) => ({ id: p.id, name: p.name, left: p.left, pid: p.pid, score: score(game, p) }))
    .sort((a, b) => b.score - a.score);
  rows.forEach((row, i) => { row.rank = i && rows[i - 1].score === row.score ? rows[i - 1].rank : i + 1; });
  return rows;
}

// 加入或離開後再加入。成功回傳 null，失敗回傳要給玩家看的原因。
export function join(game, pid, rawName) {
  const me = byDevice(game, pid);
  if (me && !me.left) return null;
  const name = String(rawName ?? '').normalize('NFC').replace(/\s+/g, '');
  const length = [...name].length;
  if (length < 1 || length > 8) return '名字請輸入 1 到 8 個字';
  if (activePlayers(game).some((p) => p !== me && p.name === name)) return '這個名字已經有人用了，請換一個';
  if (me) Object.assign(me, { name, left: false });
  else game.players.push({ id: randomId(8), pid, name, adjust: 0, left: false, removed: false });
  return null;
}

// 搶答算不算數，全部在這裡判定
export function buzz(game, pid, round) {
  if (game.step !== 'question' || game.buzz !== 'open' || round !== game.round) return false;
  const p = byDevice(game, pid);
  const r = record(game);
  if (!p || p.left || r.wrong.includes(p.id)) return false;
  game.buzz = 'idle';
  r.winner = p.id;
  r.judged = null;
  return true;
}

export function judge(game, correct) {
  const r = record(game);
  r.judged = correct;
  r.wrong = r.wrong.filter((id) => id !== r.winner);
  if (correct) r.vacant = false;
  else r.wrong.push(r.winner);
}

export function clearWinner(game) {
  Object.assign(record(game), { winner: null, judged: null });
}

export function resetQuestion(game) {
  game.records[game.index] = newRecord();
}

// 離開這一題。沒有人答對就記為從缺。
export function closeQuestion(game) {
  game.buzz = 'idle';
  const r = record(game);
  if (r.judged !== true) r.vacant = true;
}

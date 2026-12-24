// 讀取 GitHub 上的場次清單、題目 Excel 和影音檔，並檢查有沒有填錯。
const BASE = new URL('sessions/', document.baseURI);
const MODES = ['問答', '選擇', '是非'];
const KINDS = {
  jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], png: ['image', 'image/png'],
  mp3: ['audio', 'audio/mpeg'], mp4: ['video', 'video/mp4'],
};

export class LoadError extends Error {}

const urlOf = (...parts) => new URL(parts.map(encodeURIComponent).join('/'), BASE);
const kindOf = (name) => KINDS[name.split('.').pop().toLowerCase()];

async function download(url, name) {
  let response;
  try {
    // no-cache 會先問伺服器檔案有沒有更新，沒更新就用快取，不會重新下載
    response = await fetch(url, { cache: 'no-cache' });
  } catch {
    throw new LoadError(`下載「${name}」失敗，請確認網路後再試一次`);
  }
  if (response.status === 404) throw new LoadError(`找不到「${name}」，請確認檔案已經放上去，檔名和大小寫也要完全一樣`);
  if (!response.ok) throw new LoadError(`下載「${name}」失敗（${response.status}），請再試一次`);
  return response.blob();
}

function toText(cell) {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return `${cell.getUTCFullYear()}/${cell.getUTCMonth() + 1}/${cell.getUTCDate()}`;
  return String(cell).trim();
}

async function readExcel(url, name) {
  const blob = await download(url, name);
  let sheets;
  try {
    sheets = await window.readXlsxFile(blob);
  } catch {
    throw new LoadError(`打不開「${name}」，請確認它是 .xlsx 檔`);
  }
  return new Map(sheets.map(({ sheet, data }) => [sheet.trim(), data.map((row) => row.map(toText))]));
}

// 第一列是欄位名稱，之後每列轉成 { row: Excel 列號, get(欄位名稱) }，整列空白的跳過
function table(rows) {
  const headers = (rows[0] ?? []).map((h) => h.replace(/\s/g, '').toUpperCase());
  return rows.slice(1)
    .map((cells, i) => ({ row: i + 2, cells }))
    .filter(({ cells }) => cells.some(Boolean))
    .map(({ row, cells }) => ({ row, get: (name) => cells[headers.indexOf(name)] ?? '' }));
}

export async function loadFolders() {
  const sheets = await readExcel(urlOf('list.xlsx'), 'sessions/list.xlsx');
  const [rows] = sheets.values();
  return [...new Set(table(rows ?? []).map((r) => r.get('資料夾名稱')).filter(Boolean))];
}

function normalizeAnswer(mode, raw) {
  const text = raw.normalize('NFKC').trim();
  if (mode === '選擇') return text.toUpperCase();
  if (mode === '是非') {
    if (/^(○|〇|◯|o|0|v|✓|對|是|true)$/i.test(text)) return '○';
    if (/^(✕|✗|✖|╳|×|x|錯|否|false)$/i.test(text)) return '✕';
  }
  return raw;
}

export async function loadQuiz(folder) {
  const name = `sessions/${folder}/quiz.xlsx`;
  const sheets = await readExcel(urlOf(folder, 'quiz.xlsx'), name);
  const errors = [];
  const warnings = [];
  for (const sheet of ['場次', '類型', '題目']) {
    if (!sheets.has(sheet)) throw new LoadError(`「${name}」裡沒有「${sheet}」分頁`);
  }

  // 場次：大標題和遊戲說明
  let title = '';
  const rules = [];
  for (const r of table(sheets.get('場次'))) {
    if (r.get('項目') === '大標題') title = r.get('內容');
    else if (r.get('內容')) rules.push(r.get('內容'));
  }
  if (!title) errors.push('「場次」分頁沒有填大標題');

  // 類型：列的順序就是出場順序
  const types = [];
  for (const r of table(sheets.get('類型'))) {
    const type = r.get('類型');
    if (!type) errors.push(`「類型」第 ${r.row} 列沒有填類型`);
    else if (types.some((t) => t.name === type)) errors.push(`「類型」第 ${r.row} 列的「${type}」重複了`);
    else types.push({ name: type, subtitle: r.get('小標題') });
  }

  const questions = table(sheets.get('題目')).map((r) => {
    const mode = r.get('作答方式');
    const answer = normalizeAnswer(mode, r.get('正確答案'));
    const options = mode === '選擇'
      ? ['A', 'B', 'C', 'D'].map((key) => ({ key, text: r.get(`選項${key}`) }))
      : [];
    const q = {
      row: r.row,
      type: r.get('類型'),
      mode,
      text: r.get('題目'),
      file: r.get('題目檔案'),
      options: options.filter((o) => o.text),
      answer,
      answerFile: r.get('答案檔案'),
      note: r.get('備註'),
    };
    const fail = (message) => errors.push(`「題目」第 ${r.row} 列${message}`);

    if (!q.type) fail('沒有填類型');
    else if (!types.some((t) => t.name === q.type)) fail(`的類型「${q.type}」不在「類型」分頁裡`);
    if (!q.text) fail('沒有填題目');
    if (!MODES.includes(mode)) fail('的作答方式要填問答、選擇或是非');
    if (mode === '選擇') {
      if (q.options.length < 2) fail('的選項至少要有 2 個');
      else if (options.findIndex((o) => !o.text) !== -1 && options.findIndex((o) => !o.text) < q.options.length) fail('的選項中間有空格，請從 A 開始依序填');
      if (!q.options.some((o) => o.key === answer)) fail('的正確答案要填選項的代號，例如 A');
    }
    if (mode === '是非' && !['○', '✕'].includes(answer)) fail('的正確答案要填 ○ 或 ✕');
    if (mode === '問答' && !answer) warnings.push(`「題目」第 ${r.row} 列沒有填正確答案，公布時要由關主口頭說明`);
    for (const file of [q.file, q.answerFile]) {
      if (file && !kindOf(file)) fail(`的「${file}」不能用，檔案要是 JPG、PNG、MP3 或 MP4`);
    }
    return q;
  });
  if (!questions.length) errors.push('「題目」分頁裡沒有任何題目');

  for (const t of types) {
    if (!questions.some((q) => q.type === t.name)) warnings.push(`「${t.name}」沒有題目，進行時會跳過`);
  }

  // 同類型的題目集中在一起，題號接續計算
  const ordered = types.flatMap((t) => questions.filter((q) => q.type === t.name));
  ordered.forEach((q, i) => { q.label = `${q.type}-第${i + 1}題`; });
  // 類型填錯的題目也留在預覽裡，方便對照
  const orphans = questions.filter((q) => !ordered.includes(q));
  orphans.forEach((q) => { q.label = `第 ${q.row} 列`; });

  return { quiz: { folder, title, rules, types, questions: [...ordered, ...orphans] }, errors, warnings };
}

// 確認瀏覽器真的打得開這個檔案
function canOpen(url, kind) {
  return new Promise((resolve) => {
    const element = document.createElement(kind === 'image' ? 'img' : kind);
    const done = (ok) => {
      clearTimeout(timer);
      element.removeAttribute('src');
      resolve(ok);
    };
    const timer = setTimeout(() => done(true), 10000);
    element.onerror = () => done(false);
    if (kind === 'image') element.onload = () => done(true);
    else {
      element.preload = 'metadata';
      element.onloadedmetadata = () => done(kind === 'audio' || element.videoWidth > 0);
    }
    element.src = url;
  });
}

// 一次把整場的影音都下載到瀏覽器，進行中就不怕網路變慢
export async function loadMedia(quiz, onProgress) {
  const wanted = new Map(); // 檔名 → 第一次用到的列號
  for (const q of quiz.questions) {
    for (const file of [q.file, q.answerFile]) {
      if (file && kindOf(file) && !wanted.has(file)) wanted.set(file, q.row);
    }
  }
  const files = {};
  const errors = [];
  const queue = [...wanted];
  let done = 0;
  onProgress(0, wanted.size);

  async function worker() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [file, row] = next;
      const [kind, type] = kindOf(file);
      try {
        const blob = await download(urlOf(quiz.folder, file), file);
        const url = URL.createObjectURL(new Blob([blob], { type }));
        if (await canOpen(url, kind)) files[file] = { url, kind };
        else errors.push({ row, message: `「題目」第 ${row} 列的「${file}」打不開，請換一個檔案` });
      } catch (e) {
        errors.push({ row, message: `「題目」第 ${row} 列：${e.message}` });
      }
      onProgress(++done, wanted.size);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { files, errors: errors.sort((a, b) => a.row - b.row).map((e) => e.message) };
}

export function answerText(q) {
  if (q.mode === '選擇') return `${q.answer} ${q.options.find((o) => o.key === q.answer)?.text ?? ''}`;
  return q.answer;
}

'use strict';
const VERSION = 't5-1';
const $ = id => document.getElementById(id);
const yen = n => Number(n).toLocaleString('ja-JP');
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
document.documentElement.classList.toggle('app', standalone); // iOSではCSSのdisplay-modeだけに頼らない
const outbox = new Core.Outbox(localStorage);

// ---- 鍵 ----
let link = null, linkFrom = '';

function adopt(parsed, from) {
  localStorage.setItem('link', JSON.stringify(parsed));
  localStorage.setItem('linkFrom', from);
  link = parsed; linkFrom = from;
}

function loadLink() {
  const stored = localStorage.getItem('link');
  if (stored) { link = JSON.parse(stored); linkFrom = localStorage.getItem('linkFrom') || ''; }
  const inUrl = Core.parseLink(location.hash);
  if (!inUrl) return;
  // アイコンには追加したときの古いリンクが残る。一度読んだリンクで、後から貼った新しい鍵を上書きしない
  const mark = inUrl.api + '.' + inUrl.key;
  const isNew = localStorage.getItem('linkSeen') !== mark;
  if (isNew && (!link || link.key === inUrl.key || confirm('別の専用リンクが開かれた。このリンクに切り替える？'))) {
    adopt(inUrl, 'リンクから引き継いだ');
  }
  localStorage.setItem('linkSeen', mark);
  // ブラウザではホーム画面に追加するまでURLに残す。アプリとして開いたら消す
  if (standalone) history.replaceState(null, '', location.pathname);
}

function show(id) {
  const all = ['guide', 'connect', 'entry', 'history'], from = all.find(x => !$(x).hidden);
  all.forEach(x => { $(x).hidden = x !== id; });
  if (from && from !== id) Motion.enter($(id), 0, id === 'history' ? 70 : -40);
}

/** 選択中の印を付ける。新しく選ばれたものだけ弾ませる。 */
function mark(b, on) {
  if (on && b.getAttribute('aria-pressed') === 'false') Motion.pop(b);
  b.setAttribute('aria-pressed', String(on));
}

// ---- 入力 ----
const blank = () => ({ amount: '', dayMode: 'today', date: '', payer: 'いつき', for: '二人共通', category: '', settle: 'あとで精算', item: '' });
let form = blank();
let editId = null;
let editing = null; // 保存済みの記録を直しているとき { seen: 直す前の記録, kept: 途中だった入力, month: 戻る月 }

const formDate = () => form.dayMode === 'today' ? Core.day() : form.dayMode === 'yesterday' ? Core.day(-1) : form.date;
const shortDate = d => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));

function render() {
  const text = form.amount ? yen(form.amount) : '0';
  if ($('amount').textContent !== text) { $('amount').textContent = text; if (form.amount) Motion.bump($('amount')); }
  $('lcd').classList.toggle('empty', !form.amount);
  document.querySelectorAll('[data-field]').forEach(g => g.querySelectorAll('button').forEach(b =>
    mark(b, form[g.dataset.field] === b.dataset.v)));
  document.querySelectorAll('[data-day]').forEach(b => mark(b, form.dayMode === b.dataset.day));
  $('dateText').textContent = form.dayMode === 'custom' ? shortDate(form.date) : 'ほかの日';
  document.querySelector('.pick').classList.toggle('on', form.dayMode === 'custom');
  const own = form.payer === form.for;
  $('settleSeg').hidden = own; $('noSettle').hidden = !own;
  $('item').value = form.item;
  $('save').textContent = editing ? '直す' : '保存';
  $('chips').hidden = !!editing || !templates.length;
  renderNoSpend();
}

/** 今日の記録がまだないときだけ、空いている金額の欄に出す。押すと21:30の催促が来ない。 */
let noSpendBusy = false;
function renderNoSpend() {
  const t = summary && summary.today, b = $('noSpend');
  b.hidden = !t || t.date !== Core.day() || t.count > 0 || !!form.amount || !!editing || form.dayMode !== 'today' || !!$('lcdNote').textContent || outbox.all().length > 0;
  if (b.hidden) return;
  b.textContent = noSpendBusy ? '送信している' : t.noSpend ? '支出なしを取り消す' : '今日は支出なし';
  b.disabled = noSpendBusy; b.classList.toggle('busy', noSpendBusy);
}

async function toggleNoSpend() {
  const on = !summary.today.noSpend, date = Core.day();
  noSpendBusy = true; renderNoSpend();
  const r = await Core.call(link, 'nospend.set', { date, on });
  noSpendBusy = false;
  if (r.ok) {
    setSummary(r.data.summary);
    onTape = { entry: { id: '' }, text: `${shortDate(date)} ${on ? '支出なし' : '支出なしを取り消した'}`, mark: on ? '記録済' : '取消', kind: on ? 'done' : 'wait' };
    stamped = ''; paintTape(true);
  } else if (r.error.code === 'UNAUTHORIZED') return keyDead();
  else if (!form.amount && !editing) warn(problemText(r.error, 'もう一度押す'));
  renderNoSpend();
}

/** calm は注意ではない知らせ。 */
function note(text, calm) {
  $('lcdNote').textContent = text; $('lcdNote').classList.toggle('calm', !!calm);
  renderNoSpend();
}

/** 先へ進めないときの注意。見る場所も揺らす。 */
function warn(text, where) {
  note(text); Motion.shake(where || $('lcd'));
}

function press(k) {
  note('');
  if (k === 'del') form.amount = form.amount.slice(0, -1);
  else {
    const next = (form.amount + k).replace(/^0+/, '');
    if (next.length > 7) return warn('金額は7桁まで');
    form.amount = next;
  }
  render();
}

function save() {
  form.item = $('item').value;
  if ($('save').disabled) return;
  if (!form.amount) return warn('金額を入れる');
  if (!form.category) return warn('ジャンルを選ぶ', document.querySelector('.cats'));
  const entry = {
    id: editing ? editing.seen.id : editId || crypto.randomUUID(), date: formDate(), amount: Number(form.amount), payer: form.payer, for: form.for,
    category: form.category, item: form.item, settle: form.payer === form.for ? null : form.settle
  };
  if (editing) return saveEdit(entry);
  try { outbox.put({ entry, state: 'waiting', at: Date.now() }); }
  catch (e) { return warn('この端末に保存できない。空き容量を確認する'); } // 入力は残したまま
  editId = null;
  Motion.fly($('amount'), $('tape')); Motion.pop($('save'));
  form = blank(); note(''); render();
  $('item').blur();
  lastId = entry.id;
  tape(entry, '受付', 'wait', true);
  send();
}

// ---- 保存済みの記録を直す ----
const amountForm = e => ({
  amount: String(e.amount), dayMode: e.date === Core.day() ? 'today' : e.date === Core.day(-1) ? 'yesterday' : 'custom', date: e.date,
  payer: e.payer, for: e.for, category: e.category, settle: e.settle === 'その場で精算済み' ? e.settle : 'あとで精算', item: e.item
});

function startEdit(e, month) {
  form.item = $('item').value;
  editing = { seen: e, kept: { form, editId }, month };
  form = amountForm(e);
  show('entry'); note(''); render(); paintTape();
}

/** 途中だった入力に戻す。 */
function endEdit() {
  form = editing.kept.form; editId = editing.kept.editId; editing = null;
  note(''); render(); paintTape();
}

/** 直すのは返事を待つ。つながらなければ入力を残すので、もう一度「直す」を押せばよい。 */
async function saveEdit(entry) {
  const job = editing;
  $('save').disabled = true; $('save').textContent = '送信中'; $('save').classList.add('busy'); note('');
  const r = await Core.call(link, 'entries.update', { entry, seen: job.seen });
  $('save').disabled = false; $('save').classList.remove('busy');
  if (editing !== job) { render(); return; }
  if (r.ok) {
    setSummary(r.data.summary);
    retape(r.data.entry, '直した'); applyLocal(r.data.entry); flashId = r.data.entry.id; flashAt = 0; endEdit();
    if (onTape && onTape.entry.id === flashId) stamped = ''; // はんこは、入力画面に戻ったときに見せる
    return openHistory(r.data.entry.date.slice(0, 7), '直した: ' + label(r.data.entry));
  }
  render();
  if (r.error.code === 'CONFLICT') {
    job.seen = r.error.entry; paintTape();
    warn('ほかで変わっていた。上が今の内容');
  } else warn(problemText(r.error, '入力は残っている'));
}

function problemText(error, more) {
  return error.code === 'NETWORK' ? `つながらない。${more}` : error.code === 'UNAUTHORIZED' ? 'このリンクは使えない' : error.message || 'うまくいかなかった';
}

// ---- テンプレート ----
let templates = [];
try { templates = JSON.parse(localStorage.getItem('templates')) || []; } catch (e) { /* 壊れていたら取り直す */ }

function setTemplates(list) {
  templates = list || [];
  try { localStorage.setItem('templates', JSON.stringify(templates)); } catch (e) { /* 次に開いたとき取り直す */ }
  $('chips').replaceChildren(...templates.map(t => {
    const b = document.createElement('button');
    b.textContent = t.label; b.onclick = () => useTemplate(t);
    return b;
  }));
  render();
}

function useTemplate(t) {
  Object.assign(form, { category: t.category, for: t.for, payer: t.payer, item: t.item, settle: 'あとで精算' });
  if (t.amount) form.amount = String(t.amount);
  note(''); render();
}

// ---- 送信 ----
let lastId = '', sending = false, again = false, timer = 0, wait = 0, summary = null, lastCode = '', twins = [];

async function send() {
  if (sending) { again = true; return; }
  clearTimeout(timer); sending = true;
  let done;
  do {
    again = false;
    done = await Core.flush(outbox, e => Core.call(link, 'entries.create', e), onSend);
  } while (again && done);
  sending = false; again = false;
  // 通信の問題なら、間隔を延ばしながら自動で送り直す
  wait = done || lastCode === 'UNAUTHORIZED' ? 0 : Math.min((wait || 5000) * 2, 300000);
  if (wait) timer = setTimeout(send, wait);
  renderSum(); renderPanel();
}

function onSend(ev) {
  const e = ev.item.entry;
  if (ev.type === 'saved') {
    lastCode = '';
    setSummary(ev.data.summary);
    applyLocal(ev.data.entry);
    const twin = ev.data.similar && ev.data.similar.length;
    if (twin) twins.push({ entry: ev.data.entry, similar: ev.data.similar });
    if (!lastId || lastId === e.id) { tape(e, '保存済', 'done'); noteBudget(e); }
  } else if (ev.type === 'failed') {
    lastCode = ev.code;
    tape(e, ev.code === 'INVALID' ? '要修正' : '未送信', 'fail');
  }
  renderSum(); renderPanel();
}

const label = e => `${shortDate(e.date)} ${e.item || e.category} ${yen(e.amount)}円`;

let onTape = null, stamped = '';
function tape(entry, mark, kind, feed) {
  onTape = { entry, mark, kind }; paintTape(feed);
}

/** 紙に出ている記録を直したり消したりしたら、紙の表示も合わせる。 */
function retape(entry, mark) {
  if (onTape && onTape.entry.id === entry.id) onTape = { entry, mark, kind: mark === '消した' ? 'wait' : 'done' };
}

function paintTape(feed) {
  const t = editing ? { entry: editing.seen, mark: '直す前', kind: 'wait' } : onTape;
  $('stamp').hidden = !t;
  // 履歴を見ている間に変わった分は、入力画面に戻ったときに押す
  const key = t ? t.entry.id + t.mark : '', fresh = t && key !== stamped && !$('entry').hidden;
  if (fresh) stamped = key;
  if (t) { $('tapeText').textContent = t.text || label(t.entry); $('stamp').textContent = t.mark; $('stamp').className = 'stamp ' + t.kind; }
  else $('tapeText').textContent = who ? `${who}の家計簿${env === 'test' ? '（テスト）' : ''}` : '金額を入れて、ジャンルを選んで、保存';
  if (feed) Motion.feed($('tapeMain'));
  if (fresh) {
    Motion.stamp($('stamp'));
    if (t.kind === 'fail') Motion.shake($('tape')); else Motion.thud($('tape'));
  }
  renderSum();
}

/** 集計の数字を、前の値から今の値まで回す。最後は必ずサーバーの値になる。 */
let rolled = null, rollKey = '', stopRoll = () => {};
function rollSum(el, s) {
  const next = [summary.today.total, summary.month.total, s.amount], key = next.join() + s.from + summary.today.date;
  const text = v => `今日 ${yen(v[0])}円　今月 ${yen(v[1])}円\n` + (s.amount ? `未精算 ${yen(v[2])}円（${s.from}→${s.to}）` : '未精算なし');
  if (key === rollKey && el.dataset.sum) return;
  stopRoll(); el.dataset.sum = '1';
  const from = rolled && !$('entry').hidden ? rolled : next;
  if (!$('entry').hidden) { rolled = next; rollKey = key; }
  if (from === next || from.join() === next.join()) { el.textContent = text(next); return; }
  stopRoll = Motion.tween(650, p => { el.textContent = text(next.map((n, i) => p === 1 ? n : Math.round(from[i] + (n - from[i]) * p))); });
}

function renderSum() {
  const left = outbox.all().length;
  const el = $('tapeSum');
  renderNoSpend();
  el.classList.toggle('warn', !editing && ((left > 0 && !sending) || twins.length > 0));
  $('tapeGo').textContent = editing ? 'やめる' : '履歴・精算 ›';
  const sums = !editing && !(left && !sending) && !twins.length && summary;
  if (!sums) { stopRoll(); delete el.dataset.sum; }
  if (editing) el.textContent = '下で直して「直す」を押す\nやめるときは、この紙を押す';
  else if (left && !sending) {
    el.textContent = lastCode === 'UNAUTHORIZED'
      ? `未送信 ${left}件。入力は残っている\nこのリンクは使えない。開き直してつなぎ直す`
      : `未送信 ${left}件。入力は残っている\n` + (outbox.all().some(o => o.state !== 'rejected') ? 'ここを押して再送する' : 'ここを押して直す');
  } else if (twins.length) el.textContent = '同じ日・金額・ジャンルの記録がほかにもある\nここを押して確かめる';
  else if (summary) rollSum(el, summary.settlement);
  else el.textContent = sending ? '送信している' : '';
}

/** サーバーが内容を受け付けなかった記録を、入力に戻す。保存されていないのでIDはそのまま使う。 */
function edit(o) {
  form = { ...amountForm(o.entry), dayMode: 'custom' };
  editId = o.entry.id;
  show('entry'); render(); paintTape(); note('直して保存する');
}

// ---- 起動 ----
let who = '', env = '';

async function start() {
  show('entry'); setTemplates(templates); paintTape();
  send();
  const r = await Core.call(link, 'summary', {});
  if (r.ok) {
    who = r.data.user; env = r.data.env;
    if (!summary) summary = r.data.summary;
    setTemplates(r.data.templates);
    // 履歴と精算を押したらすぐ出せるように、先に読んでおく
    if (!month) loadMonth(Core.day().slice(0, 7));
    if (!money) loadMoney();
  } else if (r.error.code === 'UNAUTHORIZED') {
    lastCode = 'UNAUTHORIZED'; keyDead();
  } else who = '';
  paintTape(); renderPanel();
}

function keyDead() {
  $('connectWhy').textContent = 'この鍵は使えなくなっている。新しい専用リンクを受け取って貼り付ける。未送信の記録は消えていない。';
  show('connect');
}

document.querySelector('.pad').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); });
document.querySelectorAll('[data-field]').forEach(g => g.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  form.item = $('item').value; form[g.dataset.field] = b.dataset.v; note(''); render();
}));
document.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { form.item = $('item').value; form.dayMode = b.dataset.day; render(); }));
$('date').addEventListener('change', e => { if (e.target.value) { form.item = $('item').value; form.dayMode = 'custom'; form.date = e.target.value; render(); } });
$('save').addEventListener('click', save);
$('noSpend').addEventListener('click', toggleNoSpend);
$('item').addEventListener('input', () => { form.item = $('item').value; });
$('item').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); });
document.addEventListener('keydown', e => {
  if ($('entry').hidden || e.target.tagName === 'INPUT') return;
  if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del');
});
$('tape').addEventListener('click', () => {
  if (!editing) return openHistory(twins.length ? twins[0].entry.date.slice(0, 7) : Core.day().slice(0, 7));
  if ($('save').disabled) return;
  const month = editing.month; endEdit(); openHistory(month);
});
$('copyLink').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.href); $('guideNote').textContent = 'コピーした。ホーム画面の「家計簿」に戻って貼り付ける。'; }
  catch (e) { $('guideNote').textContent = 'コピーできない。アドレス欄を長押ししてコピーする。'; }
});
$('stayHere').addEventListener('click', start);
$('linkSave').addEventListener('click', () => {
  const p = Core.parseLink($('linkInput').value);
  if (!p) { $('connectNote').textContent = '専用リンクの形になっていない。リンク全体をコピーして貼り付ける。'; return; }
  $('linkInput').value = ''; $('connectNote').textContent = ''; lastCode = '';
  adopt(p, '貼り付けた'); start();
});
const inApp = () => link && !($('entry').hidden && $('history').hidden);
addEventListener('online', () => { if (inApp()) { wait = 0; send(); } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !inApp()) return;
  render(); // 日をまたいだら「今日」を更新する
  if (outbox.all().length) { wait = 0; send(); }
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // 使えなくても入力はできる
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();


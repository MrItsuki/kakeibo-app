'use strict';
const VERSION = 't2-3';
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
  ['guide', 'connect', 'entry'].forEach(x => { $(x).hidden = x !== id; });
}

// ---- 入力 ----
const blank = () => ({ amount: '', dayMode: 'today', date: '', payer: 'いつき', for: '二人共通', category: '', settle: 'あとで精算', item: '' });
let form = blank();
let editId = null;

const formDate = () => form.dayMode === 'today' ? Core.day() : form.dayMode === 'yesterday' ? Core.day(-1) : form.date;
const shortDate = d => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));

function render() {
  $('amount').textContent = form.amount ? yen(form.amount) : '0';
  $('lcd').classList.toggle('empty', !form.amount);
  document.querySelectorAll('[data-field]').forEach(g => g.querySelectorAll('button').forEach(b =>
    b.setAttribute('aria-pressed', String(form[g.dataset.field] === b.dataset.v))));
  document.querySelectorAll('[data-day]').forEach(b => b.setAttribute('aria-pressed', String(form.dayMode === b.dataset.day)));
  $('dateText').textContent = form.dayMode === 'custom' ? shortDate(form.date) : 'ほかの日';
  document.querySelector('.pick').classList.toggle('on', form.dayMode === 'custom');
  const own = form.payer === form.for;
  $('settleSeg').hidden = own; $('noSettle').hidden = !own;
  $('item').value = form.item;
}

function note(text) {
  $('lcdNote').textContent = text;
}

function press(k) {
  note('');
  if (k === 'del') form.amount = form.amount.slice(0, -1);
  else {
    const next = (form.amount + k).replace(/^0+/, '');
    if (next.length > 7) return note('金額は7桁まで');
    form.amount = next;
  }
  render();
}

function save() {
  form.item = $('item').value;
  if (!form.amount) return note('金額を入れる');
  if (!form.category) return note('ジャンルを選ぶ');
  const entry = {
    id: editId || crypto.randomUUID(), date: formDate(), amount: Number(form.amount), payer: form.payer, for: form.for,
    category: form.category, item: form.item, settle: form.payer === form.for ? null : form.settle
  };
  try { outbox.put({ entry, state: 'waiting', at: Date.now() }); }
  catch (e) { return note('この端末に保存できない。空き容量を確認する'); } // 入力は残したまま
  editId = null;
  form = blank(); note(''); render();
  $('item').blur();
  recent.unshift({ entry, state: 'waiting' }); recent.length = Math.min(recent.length, 10);
  tape(entry, '受付', 'wait', true);
  send();
}

// ---- 送信 ----
let recent = [], sending = false, again = false, timer = 0, wait = 0, summary = null, lastCode = '';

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
  const r = recent.find(x => x.entry.id === ev.item.entry.id);
  if (ev.type === 'saved') {
    lastCode = '';
    if (r) r.state = 'saved';
    if (ev.data.summary) { summary = ev.data.summary; }
    if (!recent[0] || recent[0].entry.id === ev.item.entry.id) tape(ev.item.entry, '保存済', 'done');
  } else if (ev.type === 'failed') {
    lastCode = ev.code;
    if (r) r.state = ev.item.state;
    tape(ev.item.entry, ev.code === 'INVALID' ? '要修正' : '未送信', 'fail');
  }
  renderSum(); renderPanel();
}

const label = e => `${shortDate(e.date)} ${e.item || e.category} ${yen(e.amount)}円`;

function tape(entry, mark, kind, feed) {
  $('tapeText').textContent = label(entry);
  $('stamp').hidden = false; $('stamp').textContent = mark; $('stamp').className = kind;
  if (feed) { const t = $('tapeMain'); t.classList.remove('feed'); void t.offsetWidth; t.classList.add('feed'); }
}

function renderSum() {
  const left = outbox.all().length;
  const el = $('tapeSum');
  el.classList.toggle('warn', left > 0 && !sending);
  if (left && !sending) {
    el.textContent = lastCode === 'UNAUTHORIZED'
      ? `未送信 ${left}件。入力は残っている\nこのリンクは使えない。開き直してつなぎ直す`
      : `未送信 ${left}件。入力は残っている\n` + (outbox.all().some(o => o.state !== 'rejected') ? 'ここを押して再送する' : 'ここを押して直す');
  } else if (summary) {
    const s = summary.settlement;
    el.textContent = `今日 ${yen(summary.today.total)}円　今月 ${yen(summary.month.total)}円\n` +
      (s.amount ? `未精算 ${yen(s.amount)}円（${s.from}→${s.to}）` : '未精算なし');
  } else el.textContent = sending ? '送信している' : '';
}

const STATE = { waiting: '未送信', rejected: '要修正', saved: '保存済' };
function renderPanel() {
  const out = outbox.all();
  const ids = new Set(out.map(o => o.entry.id));
  const rows = out.slice().reverse().concat(recent.filter(r => !ids.has(r.entry.id)));
  $('list').replaceChildren(...(rows.length ? rows.map(o => {
    const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
    a.textContent = label(o.entry) + (o.message && o.state !== 'saved' ? ` — ${o.message}` : '');
    b.textContent = STATE[o.state]; b.className = o.state === 'saved' ? 'done' : 'fail';
    li.append(a, b);
    if (o.state === 'rejected') {
      const fix = document.createElement('button');
      fix.className = 'plain'; fix.textContent = '入力に戻して直す';
      fix.onclick = () => edit(o);
      li.append(fix);
    }
    return li;
  }) : [Object.assign(document.createElement('li'), { textContent: 'まだ記録がない。金額を入れて保存すると、ここに並ぶ。' })]));
  $('resend').hidden = !out.some(o => o.state !== 'rejected');
  $('resend').disabled = sending;
  $('resend').textContent = sending ? '送信している' : 'まとめて再送する';
  const info = [['使う人', who || '確認中'], ['鍵', linkFrom], ['開き方', standalone ? 'ホーム画面のアイコン' : 'ブラウザ'], ['版', VERSION + (env === 'test' ? '（テスト）' : '')]];
  $('about').replaceChildren(...info.flatMap(([k, v]) => [
    Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]));
}

/** サーバーが内容を受け付けなかった記録だけ、入力に戻す。保存されていないのでIDはそのまま使う。 */
function edit(o) {
  const e = o.entry;
  form = { amount: String(e.amount), dayMode: 'custom', date: e.date, payer: e.payer, for: e.for, category: e.category, settle: e.settle || 'あとで精算', item: e.item };
  editId = e.id;
  recent = recent.filter(r => r.entry.id !== e.id);
  $('panel').close(); render(); note('直して保存する');
}

// ---- 起動 ----
let who = '', env = '';

async function start() {
  show('entry'); render();
  $('tapeText').textContent = '金額を入れて、ジャンルを選んで、保存';
  renderSum(); renderPanel();
  send();
  const r = await Core.call(link, 'summary', {});
  if (r.ok) {
    who = r.data.user; env = r.data.env;
    if (!summary) summary = r.data.summary;
    if (!recent.length && !outbox.all().length) $('tapeText').textContent = `${who}の家計簿${env === 'test' ? '（テスト）' : ''}`;
  } else if (r.error.code === 'UNAUTHORIZED') {
    lastCode = 'UNAUTHORIZED';
    $('connectWhy').textContent = 'この鍵は使えなくなっている。新しい専用リンクを受け取って貼り付ける。未送信の記録は消えていない。';
    show('connect');
  } else who = 'つながらないため未確認';
  renderSum(); renderPanel();
}

document.querySelector('.pad').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); });
document.querySelectorAll('[data-field]').forEach(g => g.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  form.item = $('item').value; form[g.dataset.field] = b.dataset.v; note(''); render();
}));
document.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { form.item = $('item').value; form.dayMode = b.dataset.day; render(); }));
$('date').addEventListener('change', e => { if (e.target.value) { form.item = $('item').value; form.dayMode = 'custom'; form.date = e.target.value; render(); } });
$('save').addEventListener('click', save);
$('item').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); });
document.addEventListener('keydown', e => {
  if ($('entry').hidden || $('panel').open || e.target.tagName === 'INPUT') return;
  if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del');
});
$('tape').addEventListener('click', () => { renderPanel(); $('panel').showModal(); });
$('closePanel').addEventListener('click', () => $('panel').close());
$('resend').addEventListener('click', () => { wait = 0; send(); renderPanel(); });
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
addEventListener('online', () => { if (link && !$('entry').hidden) { wait = 0; send(); } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !link || $('entry').hidden) return;
  render(); // 日をまたいだら「今日」を更新する
  if (outbox.all().length) { wait = 0; send(); }
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // 使えなくても入力はできる
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

loadLink();
if (!link) show('connect');
else if (!standalone && Core.parseLink(location.hash)) show('guide');
else start();

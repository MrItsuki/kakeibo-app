'use strict';
/** 履歴・設定と、画面の切り替え。入力画面のレシートを押すと開く。 */
let month = '', monthData = null, found = null, openId = '', showGone = false, listError = '', ticket = 0, busy = false, loading = false, workId = '', flashId = '', flashAt = 0, slide = null, freshTpl = '', tabNow = 'list';

function h(tag, props, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(k => k != null && k !== false));
  return el;
}

const who2 = f => f === '二人共通' ? '二人' : f;
const WEEK = '日月火水木金土';
const dayName = d => `${shortDate(d)}（${WEEK[new Date(d + 'T00:00:00Z').getUTCDay()]}）`;
const moveMonth = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);

// ---- 開く・読み込む ----
function openHistory(m, message) {
  show('history'); tab('list');
  notice(message || '');
  $('search').value = ''; found = null; openId = '';
  loadMonth(m);
}

function tab(name) {
  const names = ['list', 'settle', 'budget', 'setting'], view = n => document.querySelector(`[data-view=${n}]`), from = names.findIndex(n => !view(n).hidden);
  document.querySelectorAll('#tabs button').forEach(b => mark(b, b.dataset.tab === name));
  names.forEach(n => { view(n).hidden = n !== name; });
  $('monthBar').hidden = name !== 'list' && name !== 'budget';
  tabNow = name; growBars = name === 'budget';
  const to = names.indexOf(name);
  if (from >= 0 && from !== to) Motion.enter(view(name), to > from ? 40 : -40, 0);
  if (name === 'settle') loadMoney(); else renderPanel();
}

function notice(text, action, run) {
  if (text && (text !== $('noticeText').textContent || $('notice').hidden)) Motion.drop($('notice'));
  $('notice').hidden = !text; $('noticeText').textContent = text;
  $('noticeDo').hidden = !action; $('noticeDo').textContent = action || ''; $('noticeDo').onclick = run || null;
}

async function loadMonth(m) {
  const mine = ++ticket;
  if (m !== month) { monthData = null; showGone = false; }
  month = m; listError = ''; loading = true; renderPanel();
  const r = await Core.call(link, 'entries.list', { month: m });
  if (mine !== ticket) return; // 読み込み中に別の月へ移った
  loading = false; working();
  // 見えている内容と同じなら描き直さない。動きの途中で一覧が作り直されるのを防ぐ
  if (r.ok && !slide && JSON.stringify(r.data) === JSON.stringify(monthData)) return;
  if (r.ok) monthData = r.data;
  else if (r.error.code === 'UNAUTHORIZED') return keyDead();
  else listError = problemText(r.error, '');
  if (tabNow === 'list' || tabNow === 'budget') renderPanel(); // ほかの画面の動きを途中で切らない
}

async function search() {
  const text = $('search').value.trim();
  openId = '';
  if (!text) { found = null; return loadMonth(month); }
  const mine = ++ticket;
  found = { text, loading: true }; listError = ''; loading = true; renderPanel();
  const r = await Core.call(link, 'entries.search', { text });
  if (mine !== ticket) return;
  loading = false; slide = [0, 30];
  found = { text, ...(r.ok ? r.data : { count: 0, total: 0, entries: [] }) };
  if (!r.ok) listError = problemText(r.error, '');
  renderPanel();
}

/** 返事で分かった1件の変化を、読み直しを待たずに一覧へ反映する。 */
function applyLocal(e, gone) {
  [monthData, found].filter(d => d && d.entries).forEach(d => {
    const old = d.entries.find(x => x.id === e.id);
    if (old) { d.count--; d.total -= old.amount; }
    d.entries = d.entries.filter(x => x.id !== e.id);
    if (d.deleted) d.deleted = d.deleted.filter(x => x.id !== e.id);
    if (d === monthData && e.date.slice(0, 7) !== d.month) return;
    const order = (a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.row - a.row;
    if (!gone) { d.entries = [...d.entries, e].sort(order); d.count++; d.total += e.amount; }
    else if (d.deleted) d.deleted = [...d.deleted, e].sort(order);
  });
}

/** 送信中・読み込み中は、上の線を流す。 */
const working = () => $('work').classList.toggle('on', busy || loading || moneyLoading);

const reload = () => found ? search() : loadMonth(month);

// ---- 表示 ----
function renderPanel() {
  if ($('history').hidden) return;
  working();
  renderMonth();
  if (tabNow === 'list') renderList();
  if (tabNow === 'settle') renderSettle();
  if (tabNow === 'budget') renderBudget();
  if (tabNow === 'setting') {
    renderTemplates();
    const info = [['使う人', who || 'つながると表示する'], ['鍵', linkFrom], ['開き方', standalone ? 'ホーム画面のアイコン' : 'ブラウザ'], ['動き', Motion.isCalm() ? '控えめ（端末の「視差効果を減らす」がオン）' : 'あり'], ['版', VERSION + (env === 'test' ? '（テスト）' : '')]];
    $('about').replaceChildren(...info.flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })]));
  }
}

function renderMonth() {
  const hit = tabNow === 'list' && found, data = hit || monthData;
  $('monthText').textContent = hit ? `「${found.text}」` : `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`;
  $('monthSum').textContent = data && !data.loading ? `${data.count}件　${yen(data.total)}円` : listError ? '' : '読み込んでいる';
  $('prevMonth').disabled = $('nextMonth').disabled = !!hit || (tabNow === 'budget' && budgetEdit);
}

function renderList() {
  const data = found || monthData;
  const top = $('rows').scrollTop, out = [];
  out.push(...unsentBlock(), ...twinBlock());
  if (listError) out.push(h('p', { className: 'msg warn', textContent: listError }), h('button', { className: 'plain', textContent: 'もう一度読み込む', onclick: reload }));
  if (monthData && !found) monthData.problems.forEach(p => out.push(h('p', { className: 'msg warn', textContent: `要確認: シートの${p.row}行目は${p.problem}。合計に入っていない。シートで直す。` })));
  if (data && data.entries) {
    let day = '', box = null;
    data.entries.forEach(e => {
      if (e.date !== day) {
        day = e.date;
        const sum = data.entries.filter(x => x.date === day).reduce((n, x) => n + x.amount, 0);
        out.push(h('div', { className: 'day' }, h('span', {}, (found ? e.date.slice(0, 4) + '年 ' : '') + dayName(day)), h('span', {}, yen(sum) + '円')));
        box = h('div', { className: 'paper' }); out.push(box);
      }
      box.append(record(e));
    });
    if (!data.entries.length && !listError) out.push(h('p', { className: 'msg', textContent: found ? '見つからない。短い言葉か、金額の数字だけで試す。' : 'この月の記録はまだない。' }));
    if (found && found.count > found.entries.length) out.push(h('p', { className: 'msg', textContent: `新しい${found.entries.length}件だけを表示している。` }));
  }
  if (!found && monthData && monthData.deleted.length) {
    out.push(h('button', { className: 'fold', textContent: `消した記録 ${monthData.deleted.length}件 ${showGone ? '▴' : '▾'}`, onclick: () => { showGone = !showGone; renderList(); } }));
    if (showGone) out.push(h('div', { className: 'paper' }, ...monthData.deleted.map(e => record(e, true))));
  }
  $('rows').replaceChildren(...out);
  $('rows').scrollTop = top;
  if (slide && data && data.entries) { Motion.enter($('rows'), ...slide); slide = null; }
  const hit = flashId && data && data.entries && document.querySelector(`[data-id="${CSS.escape(flashId)}"]`);
  if (hit) {
    if (!flashAt) { flashAt = Date.now(); hit.scrollIntoView({ block: 'center' }); }
    Motion.glow(hit, Date.now() - flashAt);
    if (Date.now() - flashAt >= 1500) flashId = '';
  }
}

/** dated は、日付の見出しがない一覧（精算の対象）で使う。 */
function line(e, onclick, dated) {
  const state = e.settlementId ? '精算済み' : e.settle === 'その場で精算済み' ? 'その場で済み' : e.settle === 'あとで精算' ? 'あとで精算' : '';
  const small = [dated ? shortDate(e.date) : '', e.item ? e.category : '', `${e.payer}が払った`, `負担 ${who2(e.for)}`, dated ? '' : state].filter(Boolean).join('・');
  return h(onclick ? 'button' : 'div', { className: 'line', onclick: onclick || null },
    h('span', {}, h('b', { textContent: e.item || e.category }), h('small', { textContent: small })),
    h('span', { className: 'num', textContent: yen(e.amount) + '円' }));
}

function record(e, gone) {
  const open = openId === e.id;
  const top = line(e, () => {
    openId = open ? '' : e.id; renderList();
    if (!open) Motion.enter(document.querySelector(`[data-id="${CSS.escape(e.id)}"] .acts`), 0, -14);
  });
  top.setAttribute('aria-expanded', String(open));
  const box = h('div', { className: workId === e.id ? 'rec going' : 'rec' }, top);
  box.dataset.id = e.id;
  if (!open) return box;
  const b = (text, run, cls) => h('button', { textContent: text, className: cls || '', disabled: busy, onclick: run });
  const again = b('同じ内容で入れる', () => copy(e)), asTpl = b('テンプレートにする', () => askTemplate(e));
  box.append(h('div', { className: 'acts' }, ...(gone ? [b('元に戻す', () => restore(e), 'main')]
    : e.settlementId ? [h('p', { textContent: '精算済み。直すときは、先に「精算」でその精算を取り消す。' }), again, asTpl]
    : [b('直す', () => startEdit(e, month), 'main'), b('消す', () => remove(e), 'danger'), again, asTpl])));
  return box;
}

function unsentBlock() {
  const list = outbox.all();
  if (!list.length) return [];
  const box = h('div', { className: 'paper alert' }, ...list.slice().reverse().map(o => h('div', { className: 'rec' }, line(o.entry),
    o.state === 'rejected' && h('div', { className: 'acts' }, h('p', { textContent: o.message || '内容を受け付けられなかった。' }), h('button', { className: 'main', textContent: '入力に戻して直す', onclick: () => edit(o) })))));
  const out = [h('div', { className: 'day' }, h('span', {}, `未送信 ${list.length}件（入力は残っている）`)), box];
  if (list.some(o => o.state !== 'rejected')) {
    box.append(h('div', { className: 'acts' }, h('button', { className: 'main', textContent: sending ? '送信している' : 'まとめて再送する', disabled: sending, onclick: () => { wait = 0; send().then(reload); renderPanel(); } })));
  }
  return out;
}

/** 二重に入れた疑い。保存は止めず、ここで選んでもらう。 */
function twinBlock() {
  return twins.flatMap(t => [
    h('div', { className: 'day' }, h('span', {}, `${dayName(t.entry.date)} 同じ記録が${t.similar.length + 1}件あるかもしれない`)),
    h('div', { className: 'paper alert' },
      h('div', { className: workId === t.entry.id ? 'rec going' : 'rec' }, line(t.entry), h('small', { textContent: '今入れた記録' })),
      ...t.similar.map(s => h('div', { className: 'rec' }, line(s), h('small', { textContent: `前からある記録（${s.createdBy || 'シート'}が登録）` }))),
      h('div', { className: 'acts' },
        h('button', { className: 'danger', textContent: '今入れた方を消す', disabled: busy, onclick: () => remove(t.entry) }),
        h('button', { className: 'main', textContent: 'どちらも残す', onclick: () => { twins = twins.filter(x => x !== t); renderSum(); renderPanel(); } })))]);
}

// ---- 消す・戻す・もう一度入れる ----
async function change(action, data, done) {
  if (busy) return;
  busy = true; notice(action === 'entries.delete' ? '消している' : '元に戻している'); renderPanel();
  const r = await Core.call(link, action, data);
  busy = false;
  if (r.ok) {
    setSummary(r.data.summary);
    if (workId) await Promise.all([...document.querySelectorAll('.going')].map(Motion.fold));
    workId = '';
    applyLocal(r.data.entry, action === 'entries.delete');
    done(r.data); renderPanel();
  } else if (r.error.code === 'UNAUTHORIZED') return keyDead();
  else {
    workId = ''; renderPanel(); Motion.shake($('rows'));
    notice(r.error.code === 'CONFLICT' ? 'ほかで内容が変わっていた。今の内容を確かめて、もう一度押す' : problemText(r.error, '何も変わっていないか、読み込み直して確かめる'));
  }
  renderSum();
  await reload();
}

function remove(e) {
  if (busy) return;
  workId = e.id;
  return change('entries.delete', { id: e.id, seen: e }, d => {
    openId = ''; retape(d.entry, '消した'); twins = twins.filter(t => t.entry.id !== e.id && !t.similar.some(s => s.id === e.id));
    notice('消した: ' + label(d.entry), '元に戻す', () => restore(d.entry));
  });
}

function restore(e) {
  return change('entries.restore', { id: e.id }, d => { openId = ''; flashId = d.entry.id; flashAt = 0; retape(d.entry, '保存済'); notice('元に戻した: ' + label(d.entry)); });
}

/** 日付は今日にして、入力画面に写す。保存するまで記録は増えない。 */
function copy(e) {
  form = { ...amountForm(e), dayMode: 'today', date: '' }; editId = null;
  show('entry'); render(); paintTape(); note('確かめて保存する');
}

// ---- テンプレート ----
let tplFrom = null, tplId = '';

function askTemplate(e) {
  tplFrom = e; tplId = crypto.randomUUID();
  $('tplWhat').textContent = [e.category, e.item, `${e.payer}が払う`, `負担 ${who2(e.for)}`].filter(Boolean).join('・');
  $('tplName').value = (e.item || e.category).slice(0, 12);
  $('tplAmount').checked = false; $('tplAmountText').textContent = `金額（${yen(e.amount)}円）も入れる`;
  $('tplNote').textContent = ''; $('tplDialog').showModal();
}

async function saveTemplate() {
  const e = tplFrom, name = $('tplName').value.trim();
  if (!name) { $('tplNote').textContent = '名前を入れる'; Motion.shake($('tplName')); return; }
  $('tplSave').disabled = true; $('tplNote').textContent = '';
  const r = await Core.call(link, 'templates.save', { id: tplId, label: name, item: e.item, category: e.category, for: e.for, payer: e.payer, amount: $('tplAmount').checked ? e.amount : null });
  $('tplSave').disabled = false;
  if (!r.ok) { $('tplNote').textContent = problemText(r.error, 'もう一度押す'); Motion.shake($('tplDialog')); return; }
  freshTpl = name;
  setTemplates(r.data.templates); $('tplDialog').close(); openId = '';
  notice(`「${name}」を入力画面に並べた`); renderPanel();
}

function renderTemplates() {
  const rows = templates.map(t => h('div', { className: 'rec' }, h('div', { className: 'line' },
    h('span', {}, h('b', { textContent: t.label }), h('small', { textContent: [t.category, t.item, `${t.payer}が払う`, `負担 ${who2(t.for)}`, t.amount ? yen(t.amount) + '円' : '金額は毎回入れる'].filter(Boolean).join('・') })),
    h('button', { className: 'key', textContent: '消す', onclick: () => removeTemplate(t) }))));
  $('tplRows').replaceChildren(rows.length ? h('div', { className: 'paper' }, ...rows) : '',
    h('p', { className: 'msg', textContent: rows.length ? '履歴の記録を押して「テンプレートにする」で増やせる。12個まで。' : 'まだない。履歴の記録を押して「テンプレートにする」を選ぶと、入力画面にボタンが並ぶ。' }));
}

async function removeTemplate(t) {
  if (!confirm(`テンプレート「${t.label}」を消す？ 記録は消えない。`)) return;
  const r = await Core.call(link, 'templates.delete', { id: t.id });
  if (r.ok) { setTemplates(r.data.templates); notice(`テンプレート「${t.label}」を消した`); } else notice(problemText(r.error, 'まだ消えていない'));
  renderPanel();
}

// ---- 操作 ----
$('back').addEventListener('click', () => {
  show('entry'); render(); paintTape();
  const chip = freshTpl && [...$('chips').children].find(b => b.textContent === freshTpl);
  if (chip) { chip.scrollIntoView({ inline: 'center', block: 'nearest' }); Motion.wait(200).then(() => { Motion.pop(chip); Motion.glow(chip); }); }
  freshTpl = '';
});
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { notice(''); tab(b.dataset.tab); } });
$('prevMonth').addEventListener('click', () => { openId = ''; notice(''); slide = [-70, 0]; Motion.enter($('monthHead'), -40, 0); loadMonth(moveMonth(month, -1)); });
$('nextMonth').addEventListener('click', () => { openId = ''; notice(''); slide = [70, 0]; Motion.enter($('monthHead'), 40, 0); loadMonth(moveMonth(month, 1)); });
$('search').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.target.blur(); search(); } });
$('search').addEventListener('input', e => { if (!e.target.value && found) search(); });
$('tplSave').addEventListener('click', saveTemplate);
$('tplCancel').addEventListener('click', () => $('tplDialog').close());

// ---- 起動 ----
loadLink();
if (!link) show('connect');
else if (!standalone && Core.parseLink(location.hash)) show('guide');
else start();

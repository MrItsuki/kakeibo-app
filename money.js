'use strict';
/** 精算と予算。金額はサーバーが計算した整数だけを見せ、ここでは計算しない。 */
let money = null, moneyError = '', moneyTicket = 0, moneyLoading = false;
let until = '', skip = new Set(), preview = null, previewError = '', previewTimer = 0, previewTicket = 0;
let showLines = false, showCancelled = false, openPast = '', freshPast = '';

const way = s => s.from ? `${s.from} → ${s.to}` : '貸し借りなし';
const monthName = m => (m.slice(0, 4) === Core.day().slice(0, 4) ? '' : m.slice(0, 4) + '年') + Number(m.slice(5, 7)) + '月';
/** 日付。今年でなければ年も付ける。 */
const fullDate = d => (d.slice(0, 4) === Core.day().slice(0, 4) ? '' : d.slice(0, 4) + '/') + shortDate(d);
const span = (a, b) => !a ? '' : a === b ? fullDate(a) : a.slice(0, 4) === b.slice(0, 4) ? `${fullDate(a)}〜${shortDate(b)}` : `${a.slice(0, 4)}/${shortDate(a)}〜${b.slice(0, 4)}/${shortDate(b)}`;

// ---- 読み込む ----
async function loadMoney() {
  const mine = ++moneyTicket;
  moneyError = ''; moneyLoading = true; renderPanel();
  const r = await Core.call(link, 'settlements.list', {});
  if (mine !== moneyTicket) return;
  moneyLoading = false; working();
  if (r.ok) { if (JSON.stringify(r.data) === JSON.stringify(money)) return; setMoney(r.data); }
  else if (r.error.code === 'UNAUTHORIZED') return keyDead();
  else moneyError = problemText(r.error, '');
  renderPanel();
}

function setMoney(v) {
  money = v;
  if (!money.scopes.some(s => s.until === until)) until = '';
  const ids = new Set(money.entries.map(e => e.id));
  skip = new Set([...skip].filter(id => ids.has(id)));
  if (skip.size) askPreview(); else preview = null;
}

/** サーバーから新しい集計が来たら、古くなった精算の画面は読み直すまで使わない。 */
function setSummary(s) {
  if (!s) return;
  summary = s;
  if (money && ['amount', 'from', 'count'].some(k => money.scopes[0].settlement[k] !== s.settlement[k])) money = null;
  if (monthData && s.budget && monthData.month === s.budget.month) monthData.budget = s.budget;
}

// ---- 精算する範囲 ----
const scope = () => money.scopes.find(s => s.until === until);
const inScope = () => money.entries.filter(e => !until || e.date.slice(0, 7) <= until);
const picked = () => inScope().filter(e => !skip.has(e.id));
/** いまの範囲の金額。外した記録があるときは、サーバーに計算してもらう。届くまでは null。 */
const billNow = () => inScope().some(e => skip.has(e.id)) ? preview : scope().settlement;

function askPreview() {
  clearTimeout(previewTimer); preview = null; previewError = '';
  const mine = ++previewTicket, ids = picked().map(e => e.id);
  if (!ids.length || ids.length === inScope().length) return;
  previewTimer = setTimeout(async () => {
    const r = await Core.call(link, 'settlements.preview', { ids });
    if (mine !== previewTicket) return;
    if (r.ok) preview = r.data.settlement;
    else if (r.error.code === 'CONFLICT') return loadMoney();
    else previewError = problemText(r.error, '');
    renderPanel();
  }, 450);
}

function toggle(e) {
  if (skip.has(e.id)) skip.delete(e.id); else skip.add(e.id);
  askPreview(); renderSettle();
  Motion.pop(document.querySelector(`[data-pick="${CSS.escape(e.id)}"] .tick`));
}

// ---- 精算の画面 ----
let billShown = null, stopBill = () => {};
/** 金額を、前に見せた値から今の値まで回す。最後は必ずサーバーの値になる。 */
function rollBill(n) {
  const from = billShown; billShown = n;
  if (from === n) return;
  stopBill();
  if (from === null) return;
  stopBill = Motion.tween(550, p => { const el = $('billNum'); if (el) el.textContent = yen(p === 1 ? n : Math.round(from + (n - from) * p)); });
}

function renderSettle() {
  const out = [], now = money ? billNow() : summary && summary.settlement;
  const list = money ? picked() : [];
  const bill = h('div', { className: 'paper bill' });
  if (now) {
    bill.append(h('p', { className: 'billWay', textContent: now.from ? `${now.from}が${now.to}に渡す` : now.count ? '差し引きで貸し借りなし' : '未精算の記録はない' }),
      h('p', { className: 'billAmount' }, h('span', { id: 'billNum', textContent: yen(now.amount) }), h('span', { className: 'yen', textContent: '円' })));
  } else {
    bill.append(h('p', { className: 'billWay', textContent: money && !list.length ? '記録を1件以上選ぶ' : previewError || (moneyError ? '金額を読み込めない' : '計算している') }),
      h('p', { className: 'billAmount', textContent: '―' }));
  }
  if (money && money.scopes.length > 1) {
    bill.append(h('div', { className: 'chipRow', role: 'group', ariaLabel: '精算する範囲' }, ...money.scopes.map(s => {
      const b = h('button', { textContent: s.until ? monthName(s.until) + 'まで' : '全部', onclick: () => { until = s.until; askPreview(); renderSettle(); Motion.pop(document.querySelector('.chipRow [aria-pressed=true]')); } });
      b.setAttribute('aria-pressed', String(s.until === until));
      return b;
    })));
  }
  if (money && inScope().length) {
    const all = inScope(), dates = list.map(e => e.date).sort();
    bill.append(h('button', { className: 'plain go', textContent: '精算した', disabled: busy || !now || !list.length, onclick: () => askSettle(now, list) }),
      h('button', { className: 'fold', ariaExpanded: String(showLines), textContent: `対象 ${list.length}件${list.length < all.length ? `（${all.length - list.length}件を外した）` : ''} ${span(dates[0], dates[dates.length - 1])} ${showLines ? '▴' : '▾'}`, onclick: () => { showLines = !showLines; renderSettle(); } }));
    if (showLines) {
      bill.append(h('p', { className: 'hint', textContent: '今回の精算に入れない記録は、押して外す。外した分は未精算のまま残る。' }), ...all.map(e => {
        const on = !skip.has(e.id), l = line(e, () => toggle(e), true);
        l.prepend(h('span', { className: 'tick', ariaHidden: 'true', textContent: on ? '✓' : '' }));
        l.dataset.pick = e.id; l.setAttribute('aria-pressed', String(on));
        return h('div', { className: on ? 'rec' : 'rec off' }, l);
      }));
    }
  }
  out.push(bill);
  if (moneyError) out.push(h('p', { className: 'msg warn', textContent: moneyError }), h('button', { className: 'plain', textContent: 'もう一度読み込む', onclick: loadMoney }));
  if (money) {
    if (money.problems) out.push(h('p', { className: 'msg warn', textContent: `シートに内容の正しくない行が${money.problems}件あり、金額に入っていない。「履歴」に行番号が出る。` }));
    if (money.orphans) out.push(h('p', { className: 'msg warn', textContent: `精算の記録がないのに精算済みになっている支出が${money.orphans}件ある。シートの「精算ID」を消すと未精算に戻る。` }));
    const done = money.past.filter(s => !s.cancelled), off = money.past.filter(s => s.cancelled);
    if (done.length) out.push(h('div', { className: 'day' }, h('span', { textContent: 'これまでの精算' })), h('div', { className: 'paper' }, ...done.map(pastRow)));
    if (off.length) {
      out.push(h('button', { className: 'fold', ariaExpanded: String(showCancelled), textContent: `取り消した精算 ${off.length}件 ${showCancelled ? '▴' : '▾'}`, onclick: () => { showCancelled = !showCancelled; renderSettle(); } }));
      if (showCancelled) out.push(h('div', { className: 'paper' }, ...off.map(pastRow)));
    }
  }
  const top = $('settleRows').scrollTop;
  $('settleRows').replaceChildren(...out);
  $('settleRows').scrollTop = top;
  if (now) rollBill(now.amount);
  const fresh = freshPast && !busy && document.querySelector(`[data-past="${CSS.escape(freshPast)}"]`);
  if (fresh) { freshPast = ''; fresh.scrollIntoView({ block: 'nearest' }); Motion.stamp(fresh.querySelector('.stamp')); Motion.thud(fresh); Motion.glow(fresh); }
}

function pastRow(s) {
  const open = openPast === s.id;
  const small = [`${s.count}件`, span(s.first, s.last), s.createdBy ? `${s.createdBy}が記録` : '', s.note].filter(Boolean).join('・');
  const top = h('button', { className: 'line', ariaExpanded: String(open), disabled: s.cancelled, onclick: () => { openPast = open ? '' : s.id; renderSettle(); if (!open) Motion.enter(document.querySelector(`[data-past="${CSS.escape(s.id)}"] .acts`), 0, -14); } },
    h('span', {}, h('b', { textContent: `${fullDate(s.date)} ${way(s)}` }), h('small', { textContent: small })),
    h('span', { className: 'num' }, yen(s.amount) + '円', h('span', { className: s.cancelled ? 'stamp wait' : 'stamp done', textContent: s.cancelled ? '取消' : '精算済' })));
  const box = h('div', { className: s.cancelled ? 'rec off' : 'rec' }, top);
  box.dataset.past = s.id;
  if (s.changed) box.append(h('p', { className: 'msg warn', textContent: `精算した後に、シートで記録が変わっている。今の記録で計算すると ${way(s.changed)} ${yen(s.changed.amount)}円（${s.changed.count}件）。` }));
  if (open) box.append(h('div', { className: 'acts' }, h('p', { textContent: '取り消すと、この精算の記録が未精算に戻り、直せるようになる。' }), h('button', { className: 'danger', textContent: '取り消す', disabled: busy, onclick: () => askCancel(s) })));
  return box;
}

// ---- 確かめてから記録する ----
/** run は成功なら true、失敗なら見せる文を返す。失敗しても閉じないので、そのまま押し直せる。 */
function ask(title, text, action, run) {
  const go = $('askDo');
  $('askTitle').textContent = title; $('askText').textContent = text; $('askNote').textContent = '';
  go.textContent = action; go.className = action === '精算した' ? 'plain go' : 'plain'; go.disabled = $('askNo').disabled = false;
  go.onclick = async () => {
    if (busy) return;
    busy = true; go.disabled = $('askNo').disabled = true; go.textContent = '記録している'; go.classList.add('busy'); $('askNote').textContent = '';
    const r = await run();
    busy = false; go.disabled = $('askNo').disabled = false; go.textContent = action; go.classList.remove('busy');
    if (r === true) $('askDialog').close(); else { $('askNote').textContent = r; Motion.shake($('askDialog')); }
    renderPanel();
  };
  $('askDialog').showModal();
}

/** 精算か取り消しの返事を、画面のすべてに反映する。 */
function applyMoney(d) {
  if (d.summary) setSummary(d.summary);
  if (d.view) setMoney(d.view); else { money = null; loadMoney(); }
  renderSum();
  loadMonth(month); // 履歴の「精算済み」の表示も合わせる
}

function askSettle(now, list) {
  const id = crypto.randomUUID(), dates = list.map(e => e.date).sort(); // 押し直しても同じIDなので、二重に記録されない
  ask(now.amount ? `${yen(now.amount)}円を精算した？` : '貸し借りなしで締める？',
    (now.amount ? `${now.from}が${now.to}に渡したことを記録する。アプリからお金は送られない。` : '差し引き0円なので、渡すお金はない。') + `対象は${list.length}件（${span(dates[0], dates[dates.length - 1])}）。`,
    '精算した', async () => {
      const r = await Core.call(link, 'settlements.create', { id, ids: list.map(e => e.id), amount: now.amount, from: now.from });
      if (r.ok) {
        skip = new Set(); until = ''; showLines = false; freshPast = id; openPast = '';
        applyMoney(r.data);
        notice(`精算した: ${way(now)} ${yen(now.amount)}円`, '取り消す', () => askCancel(r.data.settlement));
        return true;
      }
      if (r.error.code !== 'CONFLICT') return problemText(r.error, 'もう一度押す');
      money = null; loadMoney();
      notice('ほかで記録が変わっていた。まだ精算していない。新しい金額を確かめて、もう一度押す');
      return true;
    });
}

function askCancel(s) {
  ask('この精算を取り消す？', `${fullDate(s.date)}の${way(s)} ${yen(s.amount)}円。${s.count}件が未精算に戻る。`, '取り消す', async () => {
    const r = await Core.call(link, 'settlements.cancel', { id: s.id });
    if (!r.ok) return problemText(r.error, 'もう一度押す');
    openPast = ''; applyMoney(r.data);
    notice(`取り消した: ${s.count}件が未精算に戻った`);
    return true;
  });
}

// ---- 予算 ----
let person = '', budgetEdit = false, growBars = false;

const leftText = r => !r.budget ? '予算なし' : r.left >= 0 ? `残り ${yen(r.left)}円` : `${yen(-r.left)}円オーバー`;

function bar(r) {
  const fill = h('i', {}), box = h('div', { className: r.budget && r.left < 0 ? 'meter over' : 'meter', ariaHidden: 'true' }, fill);
  fill.style.width = (r.budget ? Math.min(100, r.used / r.budget * 100) : 0) + '%';
  return box;
}

function renderBudget() {
  if (!person) person = who || 'いつき';
  document.querySelectorAll('#personSeg button').forEach(b => { mark(b, b.dataset.v === person); b.disabled = budgetEdit; });
  if (budgetEdit && $('budgetForm')) return; // 入力中の数字を消さない
  const b = monthData && monthData.budget, p = b && b.people.find(x => x.person === person), out = [];
  if (!p) out.push(h('p', { className: 'msg', textContent: listError || '読み込んでいる' }), listError && h('button', { className: 'plain', textContent: 'もう一度読み込む', onclick: () => loadMonth(month) }));
  else if (budgetEdit) out.push(budgetForm(p));
  else {
    const loose = p.budget && p.rows.some(r => !r.budget && r.used);
    out.push(h('div', { className: 'paper bill' },
      h('p', { className: 'billWay', textContent: `${person}の${Number(month.slice(5, 7))}月の支出` }),
      h('p', { className: 'billAmount' }, yen(p.used), h('span', { className: 'yen', textContent: '円' })),
      p.budget ? h('p', { className: p.left < 0 ? 'billLeft over' : 'billLeft', textContent: `予算 ${yen(p.budget)}円　${leftText(p)}` }) : h('p', { className: 'billLeft', textContent: '予算はまだ決めていない' }),
      ...p.rows.map(r => h('div', { className: 'rec cat' },
        h('div', { className: 'catHead' }, h('b', { textContent: r.category }), h('span', { className: r.budget && r.left < 0 ? 'over' : '', textContent: leftText(r) })),
        r.budget ? bar(r) : null,
        h('small', { textContent: r.budget ? `${yen(r.used)}円 / ${yen(r.budget)}円` : `${yen(r.used)}円` })))),
      h('button', { className: 'plain', textContent: p.budget ? '予算を変える' : '予算を決める', onclick: () => { budgetEdit = true; renderPanel(); Motion.enter($('budgetForm'), 0, 30); } }),
      h('p', { className: 'msg', textContent: '支出は、自分の分と「二人」の半分を足した額。' + (loose ? '予算のないジャンルは「残り」に入れていない。' : '') }));
    if (monthData.budgetProblems.length) out.push(h('p', { className: 'msg warn', textContent: `要確認: シート「予算」の${monthData.budgetProblems.join('・')}行目は内容が正しくないので使っていない。` }));
  }
  $('budgetRows').replaceChildren(...out.filter(Boolean));
  if (!p) return;
  if (slide) { Motion.enter($('budgetRows'), ...slide); slide = null; }
  if (growBars) { growBars = false; document.querySelectorAll('.meter i').forEach(Motion.grow); }
}

function budgetForm(p) {
  const form = h('form', { id: 'budgetForm', className: 'paper bill', noValidate: true });
  form.append(h('p', { className: 'billWay', textContent: `${person}の予算` }),
    h('p', { className: 'hint', textContent: `${monthName(month)}から使う。次に変えるまで、翌月以降も同じ。空にすると「予算なし」になる。` }),
    ...p.rows.map(r => h('label', { className: 'budgetRow' }, h('span', { textContent: r.category }),
      h('input', { name: r.category, inputMode: 'numeric', autocomplete: 'off', maxLength: 9, value: r.budget ? String(r.budget) : '', placeholder: 'なし' }), h('span', { textContent: '円' }))),
    h('p', { id: 'budgetNote', role: 'alert' }),
    h('button', { className: 'plain', type: 'submit', textContent: '予算を保存' }),
    h('button', { className: 'link', type: 'button', textContent: 'やめる', onclick: closeBudget }));
  form.onsubmit = e => { e.preventDefault(); saveBudget(form, p); };
  return form;
}

function closeBudget() {
  budgetEdit = false; growBars = true; $('budgetRows').replaceChildren(); renderPanel();
}

async function saveBudget(form, p) {
  const amounts = {}, go = form.querySelector('.plain');
  for (const r of p.rows) {
    const el = form.elements[r.category], text = el.value.normalize('NFKC').replace(/[,円\s]/g, '');
    if (!/^\d{0,7}$/.test(text)) { $('budgetNote').textContent = `${r.category}は、数字だけで7桁まで`; el.focus(); return Motion.shake(el); }
    amounts[r.category] = Number(text || 0);
  }
  if (document.activeElement) document.activeElement.blur();
  go.disabled = true; go.textContent = '保存している'; go.classList.add('busy'); $('budgetNote').textContent = '';
  const r = await Core.call(link, 'budgets.save', { month, person, amounts });
  go.disabled = false; go.textContent = '予算を保存'; go.classList.remove('busy');
  if (!r.ok) { $('budgetNote').textContent = problemText(r.error, '入力は残っている'); return Motion.shake(go); }
  setSummary(r.data.summary);
  if (monthData && monthData.month === r.data.budget.month) monthData.budget = r.data.budget;
  notice(r.data.changed ? `${person}の予算を保存した` : '予算は前と同じ');
  closeBudget(); renderSum();
}

/** 保存した直後に、そのジャンルの残りを金額の欄に出す。次の入力を始めたら消える。 */
function noteBudget(e) {
  const b = summary && summary.budget;
  if (!who || !b || b.month !== e.date.slice(0, 7) || editing || form.amount || $('entry').hidden) return;
  const name = e.for === '二人共通' ? who : e.for;
  const r = b.people.find(p => p.person === name).rows.find(x => x.category === e.category);
  if (r.budget) note(`${name === who ? '' : name + 'の'}${e.category} ${leftText(r)}`, r.left >= 0);
}

$('personSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled && b.dataset.v !== person) { slide = [b.dataset.v === 'みずき' ? 40 : -40, 0]; person = b.dataset.v; growBars = true; renderBudget(); } });
$('askNo').addEventListener('click', () => $('askDialog').close());
$('askDialog').addEventListener('cancel', e => { if (busy) e.preventDefault(); });

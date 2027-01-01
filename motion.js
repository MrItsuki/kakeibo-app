'use strict';
/**
 * 操作の手応え。押すと沈み、金額が紙へ飛び、はんこが落ち、消した行は畳まれる。
 * 動きは見た目だけで、終わるのを待たずに次の操作ができる。
 * 端末で「視差効果を減らす」がオンなら、位置や大きさは動かさず、色の変化だけにする。
 */
const Motion = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const SPRING = 'cubic-bezier(.3, 1.7, .5, 1)', OUT = 'cubic-bezier(.2, .8, .2, 1)';
  const wait = ms => new Promise(r => setTimeout(r, ms));

  function run(el, frames, duration, easing = OUT, more = {}) {
    if (!el || calm.matches || !el.animate) return Promise.resolve();
    el.animate(frames, { duration, easing, ...more });
    return wait(duration); // 画面が裏に回っても必ず先へ進む
  }

  // 押している間は沈める。軽く触れただけでも見えるように、少しの間は沈んだままにする
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('button, .pick');
    if (!b || b.disabled) return;
    const at = Date.now();
    b.classList.add('down');
    const up = () => {
      removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      setTimeout(() => b.classList.remove('down'), Math.max(0, 110 - (Date.now() - at)));
    };
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });

  return {
    /** 選ばれた・変わった */
    pop: el => run(el, [{ transform: 'scale(.9)' }, { transform: 'scale(1)' }], 260, SPRING),
    /** 数字が入った */
    bump: el => run(el, [{ transform: 'translateY(7px) scale(1.05)' }, { transform: 'none' }], 170),
    /** 足りない・うまくいかない */
    shake: el => run(el, [0, -9, 8, -6, 4, 0].map(x => ({ transform: `translateX(${x}px)` })), 360, 'ease-out'),
    /** 紙が1行送られる */
    feed: el => run(el, [{ transform: 'translateY(-34px)' }, { transform: 'none' }], 340, 'steps(7)'),
    /** はんこを押す */
    stamp: el => run(el, [
      { transform: 'rotate(-14deg) scale(1.6)', opacity: 0 }, { transform: 'rotate(-4deg) scale(.88)', opacity: 1, offset: .55 },
      { transform: 'rotate(-4deg) scale(1)', opacity: 1 }], 380, 'ease-in'),
    /** はんこを押された紙が沈む */
    thud: el => run(el, [{ transform: 'none' }, { transform: 'translateY(3px)' }, { transform: 'none' }], 200, 'ease-out', { delay: 200 }),
    /** 画面や一覧が入ってくる */
    enter: (el, x, y) => run(el, [{ transform: `translate(${x}px, ${y}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 280),
    /** 知らせが落ちてくる */
    drop: el => run(el, [{ transform: 'translateY(-22px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], 340, SPRING),
    /** 変わった行を光らせる。passed は光り始めてからの時間（描き直した後に続きから光らせる） */
    glow(el, passed = 0) {
      if (!el || !el.animate || passed >= 1500) return;
      const a = el.animate([{ backgroundColor: '#ffe58a' }, { backgroundColor: '#ffe58a', offset: .35 }, { backgroundColor: '#ffe58a00' }], { duration: 1500, easing: 'ease-out' });
      a.currentTime = passed;
    },
    /** 行を畳んで消す */
    fold(el) {
      const height = el.offsetHeight + 'px';
      el.style.overflow = 'hidden';
      return run(el, [{ height, opacity: 1 }, { height: '0px', opacity: 0, transform: 'translateX(-40px)' }], 260, 'ease-in', { fill: 'forwards' });
    },
    /** 棒が左から伸びる */
    grow: el => run(el, [{ transform: 'scaleX(0)' }, { transform: 'none' }], 520),
    /** from の文字を to まで飛ばす */
    fly(from, to) {
      if (calm.matches) return;
      const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), ghost = from.cloneNode(true);
      ghost.removeAttribute('id'); ghost.className = 'ghost'; ghost.setAttribute('aria-hidden', 'true');
      ghost.style.left = a.left + 'px'; ghost.style.top = a.top + 'px';
      document.body.append(ghost);
      const dx = b.left + b.width * .55 - a.left, dy = b.top - a.top;
      run(ghost, [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: .2 }], 340, 'cubic-bezier(.5, 0, .3, 1)').then(() => ghost.remove());
    },
    /** 0→1 を ms かけて渡す。最後は必ず 1 を渡す。戻り値で止める */
    tween(ms, step) {
      if (calm.matches || document.hidden) { step(1); return () => {}; }
      const t0 = performance.now(); let live = true;
      const end = setTimeout(() => { if (live) { live = false; step(1); } }, ms);
      const tick = () => { if (!live) return; const p = Math.min(1, (performance.now() - t0) / ms); step(Math.min(.999, 1 - (1 - p) ** 3)); requestAnimationFrame(tick); };
      tick();
      return () => { live = false; clearTimeout(end); };
    },
    wait,
    isCalm: () => calm.matches
  };
})();

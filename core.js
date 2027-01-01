'use strict';
/** 画面に依存しない部分。専用リンクの読み取り、日付、端末内の送信待ち、サーバーへの送信。 */
const Core = (() => {
  /** 専用リンクの # 以降「k=<接続先ID>.<鍵>」を読む。接続先はGoogleのスクリプトに限る。 */
  function parseLink(text) {
    const m = /(?:^|#)k=(AKfycb[\w-]{40,100})\.([\w-]{40,100})\s*$/.exec(String(text || '').trim());
    return m ? { api: m[1], key: m[2] } : null;
  }

  /** 日本時間の日付 YYYY-MM-DD。offset は日数。 */
  function day(offset = 0, now = Date.now()) {
    return new Date(now + 9 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
  }

  /** 送信待ち。1件を1つのキーに置くので、別の画面と同時に使っても上書きし合わない。 */
  class Outbox {
    constructor(storage) { this.s = storage; }
    put(item) { this.s.setItem('out:' + item.entry.id, JSON.stringify(item)); }
    remove(id) { this.s.removeItem('out:' + id); }
    get(id) { const t = this.s.getItem('out:' + id); return t ? JSON.parse(t) : null; }
    all() {
      const list = [];
      for (let i = 0; i < this.s.length; i++) {
        const k = this.s.key(i);
        if (k.startsWith('out:')) list.push(JSON.parse(this.s.getItem(k)));
      }
      return list.sort((a, b) => a.at - b.at);
    }
  }

  /** サーバーを呼ぶ。通信できないときも必ず {ok:false} で返す。鍵はURLではなく本文に入れる。 */
  async function call(link, action, data, fetchFn = fetch, timeout = 30000) {
    const stop = new AbortController();
    const t = setTimeout(() => stop.abort(), timeout);
    try {
      const r = await fetchFn('https://script.google.com/macros/s/' + link.api + '/exec', {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key: link.key, action, data }),
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: stop.signal
      });
      const j = await r.json();
      return j && typeof j.ok === 'boolean' ? j : { ok: false, error: { code: 'NETWORK' } };
    } catch (e) {
      return { ok: false, error: { code: 'NETWORK' } };
    } finally { clearTimeout(t); }
  }

  /**
   * 送信待ちを古い順に送る。保存できたと返事が来たものだけ消す。
   * 返事が届かなかっただけで保存済みの場合も、同じIDなのでサーバー側で1件のままになる。
   */
  async function flush(outbox, send, onChange) {
    for (const item of outbox.all()) {
      if (item.state === 'rejected') continue;
      onChange({ type: 'sending', item });
      const r = await send(item.entry);
      if (r.ok) {
        outbox.remove(item.entry.id);
        onChange({ type: 'saved', item, data: r.data });
        continue;
      }
      const code = r.error && r.error.code;
      // 内容が受け付けられなかったものは、送り直しても通らないので直してもらう
      const next = { ...item, state: code === 'INVALID' ? 'rejected' : 'waiting', code, message: (r.error && r.error.message) || '' };
      outbox.put(next);
      onChange({ type: 'failed', item: next, code });
      if (code !== 'INVALID') return false;
    }
    return true;
  }

  return { parseLink, day, Outbox, call, flush };
})();
if (typeof module !== 'undefined') module.exports = Core;

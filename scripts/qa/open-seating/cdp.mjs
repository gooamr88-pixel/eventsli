// A tiny headless-Chromium driver over the DevTools protocol (no packages).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9333 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-chrome-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });
  for (let i = 0; i < 50; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) break; } catch { /* starting */ }
    await sleep(200);
  }
  const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`)); else resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
  });
  const logs = [];
  listeners.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') logs.push(`EXCEPTION ${m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push(`console.error ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  });
  await send('Page.enable');
  await send('Runtime.enable');

  const page = {
    send, logs,
    async viewport(width, height, mobile = false) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      else await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    },
    async goto(url, { wait = 'body' } = {}) {
      await send('Page.navigate', { url });
      await page.waitFor(`document.readyState === 'complete' && !!document.querySelector(${JSON.stringify(wait)})`, 30000);
      await sleep(800);
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    },
    async waitFor(expr, ms = 15000) {
      const end = Date.now() + ms;
      for (;;) {
        try { if (await page.eval(`Boolean(${expr})`)) return true; } catch { /* not yet */ }
        if (Date.now() > end) throw new Error(`timed out waiting for: ${expr}`);
        await sleep(250);
      }
    },
    /** Click the first element matching a CSS selector whose text/label matches `re`. */
    async click(selector, re = null) {
      const ok = await page.eval(`(() => {
        const re = ${re ? `new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags)})` : 'null'};
        const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
        const el = els.find((e) => !re || re.test((e.getAttribute('aria-label') || '') + ' ' + (e.textContent || '')));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        const o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0 };
        el.dispatchEvent(new PointerEvent('pointerdown', o));
        el.dispatchEvent(new MouseEvent('mousedown', o));
        el.dispatchEvent(new PointerEvent('pointerup', o));
        el.dispatchEvent(new MouseEvent('mouseup', o));
        el.dispatchEvent(new MouseEvent('click', o));
        return true;
      })()`);
      if (!ok) throw new Error(`no element ${selector} ${re || ''}`);
      await sleep(500);
    },
    /** A real tap (touch) or click (mouse) at the centre of the matching element. */
    async tap(selector, re = null, { touch = true } = {}) {
      const box = await page.eval(`(() => {
        const re = ${re ? `new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags)})` : 'null'};
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
          .find((e) => !re || re.test((e.getAttribute('aria-label') || '') + ' ' + (e.textContent || '')));
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      if (!box) throw new Error(`no element ${selector} ${re || ''}`);
      await sleep(300);
      if (touch) {
        await send('Input.synthesizeTapGesture', { x: box.x, y: box.y, duration: 60, tapCount: 1, gestureSourceType: 'touch' });
      } else {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      }
      await sleep(600);
    },
    async type(selector, text) {
      await page.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    },
    async shot(file, { full = false } = {}) {
      let clip;
      if (full) {
        const m = await send('Page.getLayoutMetrics');
        clip = { x: 0, y: 0, width: m.cssContentSize.width, height: Math.min(m.cssContentSize.height, 6000), scale: 1 };
      }
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, ...(clip ? { clip } : {}) });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    text: () => page.eval('document.body.innerText'),
    async close() { try { ws.close(); } catch { /* gone */ } proc.kill(); },
  };
  return page;
}

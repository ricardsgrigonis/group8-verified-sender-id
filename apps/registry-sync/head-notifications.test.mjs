import assert from "node:assert/strict";
import { test } from "node:test";
import { headNotifications } from "./head-notifications.mjs";

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets = [];
  const heads = headNotifications("ws://test", {
    openSocket() {
      const ws = {
        send(raw) { this.request = JSON.parse(raw); },
        close() { this.closed = true; },
        message(fields) { this.onmessage({ data: JSON.stringify({ jsonrpc: "2.0", ...fields }) }); },
        head(id) { this.message({ method: "eth_subscription", params: {
          subscription: id, result: { number: "0x1" },
        } }); },
      };
      sockets.push(ws);
      return ws;
    },
  });
  t.after(() => heads.close());
  return { heads, sockets, clock: t.mock.timers };
}

test("heads during a scan coalesce and only the active subscription wakes the next scan", async t => {
  const { heads, sockets: [ws], clock } = fixture(t);
  ws.onopen();
  assert.deepEqual(ws.request, { jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"] });
  ws.message({ id: 1, result: "sub-a" });
  await heads.wait(3000); // First reconciliation after subscribing.
  ws.head("sub-a");
  ws.head("sub-a");
  await heads.wait(3000);

  let woke = false;
  const waiting = heads.wait(3000).then(() => { woke = true; });
  ws.onmessage({ data: "invalid" });
  ws.head("wrong-sub");
  clock.tick(2999);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(woke, false);
  ws.head("sub-a");
  await waiting;
});

test("poll while disconnected and reconcile immediately after a new subscription", async t => {
  const { heads, sockets, clock } = fixture(t);
  const old = sockets[0];
  old.onerror();
  old.onclose();
  const fallback = heads.wait(1000);
  clock.tick(1000);
  await fallback;
  clock.tick(2000);
  assert.equal(sockets.length, 2);
  sockets[1].onopen();
  const reconnected = heads.wait(3000);
  sockets[1].message({ id: 1, result: "sub-b" });
  await reconnected;
  assert.equal(old.closed, true);
  const next = heads.wait(3000);
  sockets[1].head("sub-b");
  await next;
});

test("refused subscriptions and silent peers reconnect, shutdown cancels retries", async t => {
  const { heads, sockets, clock } = fixture(t);
  sockets[0].message({ id: 1, error: { code: -32601 } });
  assert.equal(sockets[0].closed, true);
  clock.tick(3000);
  sockets[1].message({ id: 1, result: "sub-b" });
  await heads.wait(3000);
  clock.tick(30000);
  assert.equal(sockets[1].closed, true);
  const pending = heads.wait(3000);
  heads.close();
  await pending;
  clock.tick(60000);
  assert.equal(sockets.length, 2);
});

test("HTTP-only mode reconciles on the interval", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const heads = headNotifications("");
  const wait = heads.wait(3000);
  t.mock.timers.tick(3000);
  await wait;
  heads.close();
});

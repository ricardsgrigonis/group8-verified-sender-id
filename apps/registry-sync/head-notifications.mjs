// A head is a wake-up only. The worker always obtains the range and its
// registry events from HTTP, starting at its own committed database cursor.
export function headNotifications(url, {
  openSocket = (endpoint) => new WebSocket(endpoint),
  report = () => {},
} = {}) {
  let socket;
  let retryTimer;
  let idleTimer;
  let stopped = false;
  let pending = false;
  let waiter;

  function wake() {
    pending = true;
    waiter?.();
  }

  function connect() {
    if (stopped) return;
    const ws = openSocket(url);
    socket = ws;
    let subscription;
    let firstHead = true;

    function disconnected() {
      if (socket !== ws) return;
      socket = undefined;
      clearTimeout(idleTimer);
      ws.close();
      report("WebSocket disconnected; continuing HTTP reconciliation");
      retryTimer = setTimeout(connect, 3000);
    }

    // Includes opening, subscription acknowledgement, and a silently stalled
    // stream. QBFT in this sandbox produces empty blocks between registrations.
    function armDeadline() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(disconnected, 30000);
    }

    armDeadline();
    ws.onclose = ws.onerror = disconnected;
    ws.onopen = () => {
      if (socket === ws) ws.send(JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"],
      }));
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message?.jsonrpc !== "2.0") return;
      if (message.id === 1) {
        if (typeof message.result !== "string" || !message.result || message.error) {
          disconnected();
          return;
        }
        subscription = message.result;
        armDeadline();
        wake(); // Reconcile changes missed before this subscription opened.
      } else if (subscription && message.method === "eth_subscription" &&
          message.params?.subscription === subscription &&
          /^0x[0-9a-f]+$/i.test(message.params.result?.number ?? "")) {
        armDeadline();
        if (firstHead) {
          report("Received first Besu head on WebSocket subscription");
          firstHead = false;
        }
        wake();
      }
    };
  }

  if (url) connect();
  return {
    async wait(maxMs) {
      // Keep at most one wake-up if several heads arrive during a DB commit.
      if (!pending && !stopped) {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, maxMs);
          waiter = () => { clearTimeout(timer); resolve(); };
        });
        waiter = undefined;
      }
      pending = false;
    },
    close() {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(idleTimer);
      const ws = socket;
      socket = undefined;
      ws?.close();
      wake();
    },
  };
}

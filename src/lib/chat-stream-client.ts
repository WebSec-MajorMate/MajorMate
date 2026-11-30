function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// Fetch exposes 429 and Retry-After, unlike EventSource's opaque error event.
// The transport is still SSE; only the browser-side stream reader changes.
export function startChatStream(url: string, handlers: {
  onSnapshot: (data: string) => void;
  onUnavailable: (status: number) => void;
  onError: (message: string) => void;
}) {
  const controller = new AbortController();
  const { signal } = controller;
  async function run() {
    while (!signal.aborted) {
      let retryMs = 1500;
      try {
        const response = await fetch(url, { cache: "no-store", signal });
        if (!response.ok) {
          const data = await response.json();
          if (signal.aborted) return;
          handlers.onError(data.error ?? "채팅 연결을 복구하고 있어요.");
          if (response.status === 401 || response.status === 404) return;
          const seconds = Number(response.headers.get("Retry-After"));
          retryMs = response.status === 429 ? Math.min(120, Math.max(1, seconds || 5)) * 1000 : 3000;
        } else {
          if (!response.body) throw new Error("Empty chat stream");
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          try {
            while (!signal.aborted) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
              let end;
              while ((end = buffer.indexOf("\n\n")) !== -1) {
                const event = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                const lines = event.split("\n");
                const type = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
                const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
                if (signal.aborted) return;
                if (type === "snapshot") handlers.onSnapshot(data);
                if (type === "unavailable") handlers.onUnavailable(JSON.parse(data).status);
              }
            }
          } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
        }
      } catch {
        if (signal.aborted) return;
        handlers.onError("연결을 복구하고 있어요. 잠시 후 자동으로 다시 연결합니다.");
        retryMs = 3000;
      }
      await delay(retryMs, signal);
    }
  }
  void run();
  return { stop: () => controller.abort() };
}

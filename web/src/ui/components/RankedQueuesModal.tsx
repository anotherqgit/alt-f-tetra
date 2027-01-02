import { useEffect, useState } from "preact/hooks";

interface RankedQueueItem {
  id: string; name: string; description: string; ruleset: string; players: string; ratingWindow?: string;
}
interface LeaderboardRow { rank: number; player: string; rating: number; rd: number; record: string; }
interface ReceiptItem { id: string; queueId: string; summary: string; digest: string; }

interface RankedQueuesModalProps {
  onClose?: () => void;
  onToast?: (message: string, tone?: "info" | "ok" | "warn" | "danger") => void;
}

type ActiveTab = "queues" | "leaderboard" | "receipts";

const FALLBACK_QUEUES: RankedQueueItem[] = [
  { id: "1v1-ranked-standard", name: "1v1 Ranked Standard", description: "Glicko-2 rated FT5 using deterministic Guideline ruleset.", ruleset: "guideline-standard", players: "2P", ratingWindow: "±150 RD" },
  { id: "1v1-ranked-blitz", name: "1v1 Ranked Blitz", description: "High-speed FT3 with accelerated gravity and garbage cancelling.", ruleset: "guideline-blitz", players: "2P", ratingWindow: "±200 RD" },
  { id: "4p-arena-ranked", name: "4P Arena Ranked", description: "Four-player competitive lobby with deterministic badge targeting.", ruleset: "arena-4p", players: "4P", ratingWindow: "Open" },
];

const toRecords = (raw: unknown, ...keys: string[]): Record<string, unknown>[] => {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? keys.map((k) => (raw as Record<string, unknown>)[k]).find(Array.isArray) ?? []
      : [];
  return arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
};

const normalizeQueues = (raw: unknown): RankedQueueItem[] =>
  toRecords(raw, "queues").map((q, i) => ({
    id: String(q.id ?? q.queue_id ?? `queue-${i + 1}`),
    name: String(q.name ?? q.title ?? q.id ?? `Queue ${i + 1}`),
    description: String(q.description ?? "Deterministic rated matchmaking queue."),
    ruleset: String(q.ruleset ?? q.ruleset_id ?? "standard"),
    players: q.max_players ? `${String(q.max_players)}P` : String(q.players ?? "2P"),
    ratingWindow: q.max_rating_diff ? `±${String(q.max_rating_diff)}` : undefined,
  }));

const normalizeLeaderboard = (raw: unknown): LeaderboardRow[] =>
  toRecords(raw, "leaderboard", "entries").map((r, i) => ({
    rank: Number(r.rank ?? i + 1),
    player: String(r.player ?? r.handle ?? r.player_id ?? r.name ?? "Unknown"),
    rating: Math.round(Number(r.rating ?? r.glicko_rating ?? 1500)),
    rd: Math.round(Number(r.rd ?? r.rating_deviation ?? 350)),
    record: typeof r.record === "string" ? r.record : `${Number(r.wins ?? 0)}W-${Number(r.losses ?? 0)}L`,
  }));

const normalizeReceipts = (raw: unknown): ReceiptItem[] =>
  toRecords(raw, "receipts").map((r, i) => ({
    id: String(r.match_id ?? r.id ?? `rcpt-${i + 1}`),
    queueId: String(r.queue_id ?? r.queue ?? "ranked"),
    summary: String(r.summary ?? (r.winner ? `Winner: ${String(r.winner)}` : "Verified match receipt")),
    digest: String(r.state_hash ?? r.digest ?? r.signature ?? "verified").slice(0, 16),
  }));

export function RankedQueuesModal({ onClose, onToast }: RankedQueuesModalProps) {
  const [tab, setTab] = useState<ActiveTab>("queues");
  const [queues, setQueues] = useState<RankedQueueItem[]>(FALLBACK_QUEUES);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptItem[]>([]);
  const [offlineMode, setOfflineMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);

    const fetchJson = async (url: string): Promise<unknown | null> => {
      try {
        const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      }
    };

    void (async () => {
      const [liveQueues, liveBoard, liveReceipts] = await Promise.all([
        fetchJson("/api/queues"),
        fetchJson("/api/leaderboard"),
        fetchJson("/api/receipts/recent"),
      ]);
      if (signal.aborted) return;

      const parsedQueues = normalizeQueues(liveQueues);
      if (parsedQueues.length > 0) {
        setQueues(parsedQueues);
        setOfflineMode(false);
      } else {
        const localRules = (await fetchJson("./data/matchmaking-rules.json")) ?? (await fetchJson("/data/matchmaking-rules.json"));
        if (signal.aborted) return;
        const preview = normalizeQueues(localRules);
        setQueues(preview.length > 0 ? preview : FALLBACK_QUEUES);
        setOfflineMode(true);
      }
      setLeaderboard(normalizeLeaderboard(liveBoard));
      setReceipts(normalizeReceipts(liveReceipts));
      setLoading(false);
    })();

    return () => controller.abort();
  }, [reloadTick]);

  const handleJoinQueue = (queueId: string, queueName: string) => {
    window.dispatchEvent(new CustomEvent("altft:join-queue", { detail: { queueId } }));
    onToast?.(`Joining queue: ${queueName}`, "ok");
    onClose?.();
  };

  return (
    <div class="hm-ranked-modal">
      <div class="hm-ranked-bar">
        <div class="hm-ranked-tabs" role="tablist" aria-label="Ranked sections">
          {(["queues", "leaderboard", "receipts"] as ActiveTab[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              class={`hm-btn hm-tab-btn ${tab === t ? "hm-btn--active" : ""}`}
              onClick={() => setTab(t)}
            >
              {t === "queues" ? "Live Queues" : t === "leaderboard" ? "Glicko-2 Standings" : "Verified Receipts"}
            </button>
          ))}
        </div>
        <div class="hm-ranked-status">
          <span class={`hm-status-pill ${offlineMode ? "hm-status-pill--warn" : "hm-status-pill--ok"}`}>
            {loading ? "Syncing..." : offlineMode ? "Offline Preview" : "Live Relay"}
          </span>
          <button type="button" class="hm-btn" onClick={() => setReloadTick((n) => n + 1)}>Refresh</button>
        </div>
      </div>

      {tab === "queues" && (
        <div class="hm-queue-grid">
          {queues.map((q) => (
            <article key={q.id} class="hm-queue-card">
              <div class="hm-queue-head">
                <h4 class="hm-queue-title">{q.name}</h4>
                <span class="hm-status-pill">{q.players} · {q.ruleset}</span>
              </div>
              <p class="hm-queue-desc">{q.description}</p>
              <div class="hm-queue-foot">
                <span class="hm-palette-meta">ID: {q.id}{q.ratingWindow ? ` · ${q.ratingWindow}` : ""}</span>
                <button type="button" class="hm-btn hm-btn--active" onClick={() => handleJoinQueue(q.id, q.name)}>
                  Join Queue
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === "leaderboard" && (
        <div class="hm-ranked-panel">
          {leaderboard.length === 0 ? (
            <p class="hm-empty-state">No live Glicko-2 standings available yet. Connect to the relay server to view ranked players.</p>
          ) : (
            <table class="hm-leaderboard-table">
              <thead>
                <tr><th>#</th><th>Player</th><th>Rating</th><th>RD</th><th>Record</th></tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={`${row.rank}-${row.player}`}>
                    <td>{row.rank}</td>
                    <td>{row.player}</td>
                    <td class="hm-mono">{row.rating}</td>
                    <td class="hm-mono">±{row.rd}</td>
                    <td class="hm-mono">{row.record}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "receipts" && (
        <div class="hm-receipt-list">
          {receipts.length === 0 ? (
            <p class="hm-empty-state">No recent server-verified match receipts available.</p>
          ) : (
            receipts.map((r) => (
              <div key={r.id} class="hm-receipt-row">
                <div>
                  <div class="hm-receipt-title">{r.summary}</div>
                  <div class="hm-palette-meta">{r.id} · {r.queueId}</div>
                </div>
                <span class="hm-status-pill hm-mono">{r.digest}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState, useCallback } from "react";

const API = import.meta.env.VITE_API_URL;

async function api(path, options) {
  const res = await fetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = res.status;
    throw err;
  }
  return data;
}

function AddForm({ title, placeLabel, placeKey, onDone }) {
  const [place, setPlace] = useState("");
  const [item, setItem] = useState("");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!place.trim() || !item.trim() || !(Number(qty) > 0)) return;
    setBusy(true);
    await onDone({ [placeKey]: place.trim(), item: item.trim(), qty: Number(qty) });
    setPlace(""); setItem(""); setQty("");
    setBusy(false);
  }

  return (
    <form className="add" onSubmit={submit}>
      <h3>{title}</h3>
      <input placeholder={placeLabel} value={place} onChange={(e) => setPlace(e.target.value)} />
      <div className="row">
        <input placeholder="Item (e.g. Blankets)" value={item} onChange={(e) => setItem(e.target.value)} />
        <input className="qty" type="number" min="1" placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} />
      </div>
      <button disabled={busy}>{busy ? "Adding…" : "Add"}</button>
    </form>
  );
}

export default function App() {
  const [name, setName] = useState(() => {
    try { return localStorage.getItem("volunteer") || ""; } catch { return ""; }
  });
  const [bundles, setBundles] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([api("/bundles"), api("/requests")]);
      setBundles(b);
      setRequests(r);
      setError("");
    } catch {
      setError("Can't reach the server. Retrying…");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    try { localStorage.setItem("volunteer", name); } catch { /* ignore */ }
  }, [name]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  async function act(id, action) {
    if (!name.trim()) {
      setNotice("Enter your name at the top first.");
      return;
    }
    try {
      await api(`/bundles/${id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ volunteer: name.trim() }),
      });
      setNotice(action === "claim" ? "Claimed! Thank you 💙" : "Marked as delivered 🎉");
    } catch (e) {
      setNotice(e.status === 409 && action === "claim"
        ? "Someone just claimed this first."
        : e.message || "Something went wrong.");
    }
    load();
  }

  async function add(path, body) {
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      load();
    } catch {
      setNotice("Couldn't add that. Try again.");
    }
  }

  const me = name.trim();

  return (
    <div className="app">
      <header>
        <h1>🧣 Blanket Run</h1>
        <input
          className="name"
          placeholder="Your name (volunteer)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </header>

      {notice && <div className="notice">{notice}</div>}
      {error && <div className="error">{error}</div>}

      <main>
        <section>
          <h2>Available bundles</h2>
          {loading && <p className="muted">Loading…</p>}
          {!loading && bundles.length === 0 && <p className="muted">No bundles yet. Add one below.</p>}
          {bundles.map((b) => (
            <div key={b.id} className={`card ${b.status.toLowerCase()}`}>
              <div className="top">
                <strong>{b.qty} × {b.item}</strong>
                <span className={`badge ${b.status.toLowerCase()}`}>{b.status}</span>
              </div>
              <div className="muted">📍 {b.place}</div>
              {b.status === "CLAIMED" && <div className="muted">Claimed by {b.claimedBy}</div>}
              {b.status === "OPEN" && (
                <button onClick={() => act(b.id, "claim")}>Claim pickup</button>
              )}
              {b.status === "CLAIMED" && b.claimedBy === me && (
                <button onClick={() => act(b.id, "deliver")}>Mark delivered</button>
              )}
            </div>
          ))}
          <AddForm title="Add a bundle" placeLabel="Pickup point" placeKey="point" onDone={(b) => add("/bundles", b)} />
        </section>

        <section>
          <h2>Shelter requests</h2>
          {!loading && requests.length === 0 && <p className="muted">No requests yet.</p>}
          {requests.map((r) => (
            <div key={r.id} className="card request">
              <strong>{r.qty} × {r.item}</strong>
              <div className="muted">🏠 {r.place}</div>
            </div>
          ))}
          <AddForm title="Post a need" placeLabel="Shelter name" placeKey="shelter" onDone={(r) => add("/requests", r)} />
        </section>
      </main>
    </div>
  );
}
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = import.meta.env.VITE_API_URL;

async function api(path, options) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: options?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = res.status;
    throw err;
  }
  return data;
}

const norm = (s) => (s || "").trim().toLowerCase();
const noun = (n, word) => (n === 1 ? word : `${word}s`);
const ORDER = { OPEN: 0, CLAIMED: 1, DELIVERED: 2 };

function AddForm({ label, placeLabel, placeKey, onAdd }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState("");
  const [item, setItem] = useState("");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = place.trim() && item.trim() && Number(qty) > 0;

  async function submit(e) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const ok = await onAdd({
      [placeKey]: place.trim(),
      item: item.trim(),
      qty: Math.floor(Number(qty)),
    });
    setBusy(false);
    if (ok) {
      setPlace("");
      setItem("");
      setQty("");
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <button className="btn ghost" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }

  return (
    <form className="panel" onSubmit={submit}>
      <label>
        {placeLabel}
        <input value={place} onChange={(e) => setPlace(e.target.value)} autoFocus />
      </label>
      <div className="two">
        <label>
          Item
          <input
            placeholder="Blankets, jackets"
            value={item}
            onChange={(e) => setItem(e.target.value)}
          />
        </label>
        <label className="narrow">
          Quantity
          <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
      </div>
      <div className="actions">
        <button className="btn primary" disabled={!valid || busy}>
          {busy ? "Saving…" : label}
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Bundle({ b, me, requests, onAct }) {
  const mine = me && b.claimedBy === me;
  const status = b.status.toLowerCase();

  const matches = useMemo(
    () =>
      requests
        .filter((r) => norm(r.item) === norm(b.item))
        .sort((x, y) => y.qty - x.qty),
    [requests, b.item]
  );
  const [pick, setPick] = useState("");
  const chosen = matches.some((r) => r.id === pick) ? pick : matches[0]?.id || "";

  const dest = b.destId ? requests.find((r) => r.id === b.destId) : null;
  let changed = null;
  if (b.status === "CLAIMED" && b.destId) {
    if (!dest) changed = `${b.destPlace} removed this need.`;
    else if (dest.qty !== b.destQty)
      changed = `${b.destPlace} changed its need from ${b.destQty} to ${dest.qty}.`;
  }
  const alternative = changed ? matches.find((r) => r.id !== b.destId) : null;

  return (
    <li className={`bundle ${status}`}>
      <div className="qty-big">{b.qty}</div>
      <div className="bundle-body">
        <h3>{b.item}</h3>
        <p className="where">{b.place}</p>
        <p className="state">
          {b.status === "OPEN" && "Waiting for a volunteer"}
          {b.status === "CLAIMED" && `Claimed by ${b.claimedBy}${mine ? " (you)" : ""}`}
          {b.status === "DELIVERED" && "Delivered"}
        </p>

        {b.status === "OPEN" && matches[0] && (
          <p className="match">
            Best match: {matches[0].place} needs {matches[0].qty} {matches[0].item}
          </p>
        )}
        {b.status === "OPEN" && matches.length > 1 && (
          <label className="dest">
            Deliver to
            <select value={chosen} onChange={(e) => setPick(e.target.value)}>
              {matches.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.place} ({r.qty})
                </option>
              ))}
            </select>
          </label>
        )}
        {b.status === "OPEN" && (
          <button
            className="btn primary"
            onClick={() => onAct(b.id, "claim", { destinationId: chosen || undefined })}
          >
            Claim pickup
          </button>
        )}

        {b.status === "CLAIMED" && b.destPlace && !changed && (
          <p className="route">Delivering to {b.destPlace}</p>
        )}
        {changed && (
          <div className="flag" role="alert">
            <strong>Heads up.</strong> {changed}
            {mine && (
              <div className="actions">
                {dest && (
                  <button
                    className="btn ghost sm"
                    onClick={() => onAct(b.id, "redirect", { destinationId: dest.id })}
                  >
                    Keep going to {dest.place}
                  </button>
                )}
                {alternative && (
                  <button
                    className="btn primary sm"
                    onClick={() => onAct(b.id, "redirect", { destinationId: alternative.id })}
                  >
                    Redirect to {alternative.place} ({alternative.qty})
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {b.status === "CLAIMED" && mine && (
          <button className="btn primary" onClick={() => onAct(b.id, "deliver")}>
            Mark delivered
          </button>
        )}
      </div>
    </li>
  );
}

function Need({ r, have }) {
  const pct = Math.min(100, Math.round((have / r.qty) * 100));
  return (
    <li className="need">
      <div className="need-top">
        <h3>
          {r.item} for {r.place}
        </h3>
        <span className="need-qty">{r.qty}</span>
      </div>
      <div className="meter" aria-hidden="true">
        <div style={{ width: `${pct}%` }} />
      </div>
      <p className="state">
        {have >= r.qty ? "Stock covers this need" : `${have} of ${r.qty} in stock`}
      </p>
    </li>
  );
}

export default function App() {
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem("volunteer") || "";
    } catch {
      return "";
    }
  });
  const [bundles, setBundles] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const nameRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([api("/bundles"), api("/requests")]);
      setBundles(Array.isArray(b) ? b : []);
      setRequests(Array.isArray(r) ? r : []);
      setError("");
    } catch {
      setError("Can't reach the server. Trying again every 5 seconds.");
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
    try {
      localStorage.setItem("volunteer", name);
    } catch {
      /* storage unavailable */
    }
  }, [name]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const me = name.trim();

  async function act(id, action, extra = {}) {
    if (!me) {
      setToast({ text: "Enter your name first, then try again.", bad: true });
      nameRef.current?.focus();
      return;
    }
    try {
      await api(`/bundles/${id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ volunteer: me, ...extra }),
      });
      setToast({
        text:
          action === "claim"
            ? "Pickup claimed"
            : action === "redirect"
            ? "Destination updated"
            : "Marked as delivered",
      });
    } catch (e) {
      setToast({
        text:
          e.status === 409 && action === "claim"
            ? "Someone claimed this first. The list is updated."
            : e.message || "Something went wrong. Try again.",
        bad: true,
      });
    }
    load();
  }

  async function add(path, body, doneText) {
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      setToast({ text: doneText });
      load();
      return true;
    } catch {
      setToast({ text: "Couldn't save that. Check your connection and try again.", bad: true });
      return false;
    }
  }

  const sorted = useMemo(
    () => [...bundles].sort((a, c) => ORDER[a.status] - ORDER[c.status]),
    [bundles]
  );

  const stats = useMemo(() => {
    const open = bundles.filter((b) => b.status === "OPEN");
    return {
      waiting: open.reduce((n, b) => n + b.qty, 0),
      points: new Set(open.map((b) => norm(b.place))).size,
      needed: requests.reduce((n, r) => n + r.qty, 0),
      shelters: new Set(requests.map((r) => norm(r.place))).size,
      delivered: bundles.filter((b) => b.status === "DELIVERED").length,
    };
  }, [bundles, requests]);

  const stock = useMemo(() => {
    const m = {};
    bundles
      .filter((b) => b.status !== "DELIVERED")
      .forEach((b) => {
        const k = norm(b.item);
        m[k] = (m[k] || 0) + b.qty;
      });
    return m;
  }, [bundles]);

  const empty = bundles.length === 0 && requests.length === 0;

  return (
    <>
      <div className="stripes" aria-hidden="true" />
      <div className="wrap">
        <header className="top">
          <span className="brand">Blanket Run</span>
          <label className="who">
            Volunteering as
            <input
              ref={nameRef}
              value={name}
              placeholder="Your name"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </header>

        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}

        {loading ? (
          <h1 className="hero">Checking what's out there…</h1>
        ) : empty ? (
          <h1 className="hero">Nothing here yet. Add the first bundle or post a shelter's need.</h1>
        ) : (
          <h1 className="hero">
            <b className="supply">{stats.waiting}</b> {noun(stats.waiting, "item")} waiting at{" "}
            {stats.points} pickup {noun(stats.points, "point")}.{" "}
            <b className="demand">{stats.needed}</b> needed at {stats.shelters}{" "}
            {noun(stats.shelters, "shelter")}.
          </h1>
        )}
        {!loading && !empty && (
          <p className="sub">
            {stats.delivered} {noun(stats.delivered, "bundle")} delivered so far.
          </p>
        )}

        <div className="cols">
          <section aria-labelledby="h-bundles">
            <h2 id="h-bundles">Bundles to pick up</h2>
            {!loading && bundles.length === 0 && (
              <p className="empty">No bundles yet. Add one and a volunteer can claim it.</p>
            )}
            <ul className="list">
              {sorted.map((b) => (
                <Bundle key={b.id} b={b} me={me} requests={requests} onAct={act} />
              ))}
            </ul>
            <AddForm
              label="Add a bundle"
              placeLabel="Pickup point"
              placeKey="point"
              onAdd={(body) => add("/bundles", body, "Bundle added")}
            />
          </section>

          <section aria-labelledby="h-needs">
            <h2 id="h-needs">Needed at shelters</h2>
            {!loading && requests.length === 0 && (
              <p className="empty">No needs posted yet. Shelters can post what they're short of.</p>
            )}
            <ul className="list">
              {requests.map((r) => (
                <Need key={r.id} r={r} have={stock[norm(r.item)] || 0} />
              ))}
            </ul>
            <AddForm
              label="Post a need"
              placeLabel="Shelter name"
              placeKey="shelter"
              onAdd={(body) => add("/requests", body, "Need posted")}
            />
          </section>
        </div>
      </div>

      {toast && (
        <div className={`toast${toast.bad ? " bad" : ""}`} role="status">
          {toast.text}
        </div>
      )}
    </>
  );
}
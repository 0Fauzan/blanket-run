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
const COMMON_ITEMS = ["Blankets", "Jackets", "Sweaters", "Woolen caps", "Socks"];

const fmt = (t) =>
  new Date(t * 1000).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

// How many units a shelter still needs, not counting deliveries already on the way
// from other volunteers, except the bundle given in excludeId.
function remaining(r, bundles, excludeId) {
  const inbound = bundles
    .filter((b) => b.status === "CLAIMED" && b.destId === r.id && b.id !== excludeId)
    .reduce((n, b) => n + b.qty, 0);
  return Math.max(0, r.qty - (r.received || 0) - inbound);
}

// Eligible shelters for a bundle, best first. Never includes shelters that don't need
// the item or have nothing left to receive.
function rankShelters(b, requests, bundles) {
  return requests
    .filter((r) => norm(r.item) === norm(b.item))
    .map((r) => {
      const rem = remaining(r, bundles, b.id);
      const usable = Math.min(b.qty, rem);
      const fill = rem ? usable / rem : 0;
      const use = usable / b.qty;
      return { r, rem, usable, leftover: b.qty - usable, score: 0.5 * fill + 0.5 * use };
    })
    .filter((x) => x.rem > 0)
    .sort((a, c) => c.score - a.score);
}

function reasonFor(x) {
  const covers =
    x.usable >= x.rem ? "all of it" : `${Math.round((x.usable / x.rem) * 100)}% of it`;
  const extra = x.leftover > 0 ? `, and ${x.leftover} would be left over` : "";
  return `${x.r.place} still needs ${x.rem} ${x.r.item.toLowerCase()}. This bundle covers ${covers}${extra}.`;
}

function eventsOf(b) {
  if (b.events?.length) return b.events;
  const out = [{ t: b.createdAt, e: `Added at ${b.place}` }];
  if (b.claimedAt) out.push({ t: b.claimedAt, e: `Claimed by ${b.claimedBy}` });
  if (b.deliveredAt) out.push({ t: b.deliveredAt, e: "Delivered" });
  return out;
}

function Timeline({ b }) {
  const events = eventsOf(b);
  return (
    <details className="timeline">
      <summary>Timeline ({events.length})</summary>
      <ol>
        {events.map((e, i) => (
          <li key={i}>
            <span>{e.e}</span>
            <time>{fmt(e.t)}</time>
          </li>
        ))}
      </ol>
    </details>
  );
}

function AddForm({ label, placeLabel, placeKey, onAdd }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState("");
  const [choice, setChoice] = useState(COMMON_ITEMS[0]);
  const [other, setOther] = useState("");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);
  const item = choice === "Other" ? other.trim() : choice;
  const valid =
    place.trim().length >= 2 && item.length >= 2 && Number(qty) >= 1 && Number(qty) <= 1000;

  async function submit(e) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const ok = await onAdd({
      [placeKey]: place.trim(),
      item,
      qty: Math.floor(Number(qty)),
    });
    setBusy(false);
    if (ok) {
      setPlace("");
      setChoice(COMMON_ITEMS[0]);
      setOther("");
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
        <input
          value={place}
          maxLength={60}
          onChange={(e) => setPlace(e.target.value)}
          autoFocus
        />
      </label>
      <div className="two">
        <label>
          Item
          <select value={choice} onChange={(e) => setChoice(e.target.value)}>
            {COMMON_ITEMS.map((i) => (
              <option key={i}>{i}</option>
            ))}
            <option>Other</option>
          </select>
        </label>
        <label className="narrow">
          Quantity
          <input
            type="number"
            min="1"
            max="1000"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
      </div>
      {choice === "Other" && (
        <label>
          Item name
          <input value={other} maxLength={30} onChange={(e) => setOther(e.target.value)} />
        </label>
      )}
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

function Bundle({ b, me, requests, bundles, onAct }) {
  const mine = me && b.claimedBy === me;
  const status = b.status.toLowerCase();

  const ranked = useMemo(() => rankShelters(b, requests, bundles), [b, requests, bundles]);
  const [pick, setPick] = useState("");
  const chosen = ranked.some((x) => x.r.id === pick) ? pick : ranked[0]?.r.id || "";
  const chosenRank = ranked.find((x) => x.r.id === chosen);

  const dest = b.destId ? requests.find((r) => r.id === b.destId) : null;
  let changed = null;
  if (b.status === "CLAIMED" && b.destId) {
    if (!dest) changed = `${b.destPlace} removed this need.`;
    else if (dest.qty !== b.destQty)
      changed = `${b.destPlace} changed its need from ${b.destQty} to ${dest.qty}.`;
    else if ((dest.received || 0) >= dest.qty)
      changed = `${b.destPlace} has already received everything it asked for.`;
  }
  const alternatives = changed
    ? rankShelters(b, requests.filter((r) => r.id !== b.destId), bundles)
    : [];
  const alt = alternatives[0];
  const canKeep = dest && (dest.received || 0) < dest.qty;

  return (
    <li className={`bundle ${status}`}>
      <div className="qty-big">{b.qty}</div>
      <div className="bundle-body">
        <h3>{b.item}</h3>
        <p className="where">{b.place}</p>
        <p className="state">
          {b.status === "OPEN" && "Waiting for a volunteer"}
          {b.status === "CLAIMED" && `Claimed by ${b.claimedBy}${mine ? " (you)" : ""}`}
          {b.status === "DELIVERED" &&
            (b.destPlace ? `Delivered to ${b.destPlace}` : "Delivered")}
        </p>

        {b.status === "OPEN" &&
          (ranked.length ? (
            <>
              <p className="why">
                <strong>{chosen === ranked[0].r.id ? "Recommended:" : "Your choice:"}</strong>{" "}
                {reasonFor(chosenRank)}
              </p>
              {ranked.length > 1 && (
                <label className="dest">
                  Deliver to
                  <select value={chosen} onChange={(e) => setPick(e.target.value)}>
                    {ranked.map((x) => (
                      <option key={x.r.id} value={x.r.id}>
                        {x.r.place} (needs {x.rem})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          ) : (
            <p className="why muted-note">No shelter needs this item right now.</p>
          ))}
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
            {alt && <p className="why">{reasonFor(alt)}</p>}
            {mine && (
              <div className="actions">
                {canKeep && (
                  <button
                    className="btn ghost sm"
                    onClick={() => onAct(b.id, "redirect", { destinationId: dest.id })}
                  >
                    Keep going to {dest.place}
                  </button>
                )}
                {alt && (
                  <button
                    className="btn primary sm"
                    onClick={() => onAct(b.id, "redirect", { destinationId: alt.r.id })}
                  >
                    Redirect to {alt.r.place} (needs {alt.rem})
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

        <Timeline b={b} />
      </div>
    </li>
  );
}

function Need({ r, bundles }) {
  const received = Math.min(r.received || 0, r.qty);
  const inbound = bundles
    .filter((b) => b.status === "CLAIMED" && b.destId === r.id)
    .reduce((n, b) => n + b.qty, 0);
  const stillNeeded = Math.max(0, r.qty - received);
  const uncovered = Math.max(0, r.qty - received - inbound);
  const done = received >= r.qty;
  const gotPct = (received / r.qty) * 100;
  const comingPct = Math.min(100 - gotPct, (inbound / r.qty) * 100);

  return (
    <li className={`need${done ? " done" : ""}`}>
      <div className="need-top">
        <h3>
          {r.item} for {r.place}
        </h3>
        <span className="need-qty">{done ? "Done" : stillNeeded}</span>
      </div>
      <div className="meter" aria-hidden="true">
        <div className="got" style={{ width: `${gotPct}%` }} />
        <div className="coming" style={{ width: `${comingPct}%` }} />
      </div>
      <p className="state">
        {done
          ? `Fulfilled: ${received} delivered`
          : `${received} delivered, ${inbound} on the way, ${uncovered} not yet covered`}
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
            : "Delivered. The shelter's remaining need is updated.",
      });
    } catch (e) {
      setToast({
        text:
          e.status === 409 && action === "claim" && e.message.startsWith("Already")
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
    } catch (e) {
      setToast({
        text:
          e.status === 400
            ? e.message.replace("Bad request: ", "")
            : "Couldn't save that. Check your connection and try again.",
        bad: true,
      });
      return false;
    }
  }

  const sorted = useMemo(
    () => [...bundles].sort((a, c) => ORDER[a.status] - ORDER[c.status]),
    [bundles]
  );

  const sortedRequests = useMemo(
    () =>
      [...requests].sort(
        (a, c) => ((a.received || 0) >= a.qty) - ((c.received || 0) >= c.qty)
      ),
    [requests]
  );

  const stats = useMemo(() => {
    const open = bundles.filter((b) => b.status === "OPEN");
    const unmet = requests.filter((r) => (r.received || 0) < r.qty);
    return {
      waiting: open.reduce((n, b) => n + b.qty, 0),
      points: new Set(open.map((b) => norm(b.place))).size,
      needed: unmet.reduce((n, r) => n + (r.qty - (r.received || 0)), 0),
      shelters: new Set(unmet.map((r) => norm(r.place))).size,
      delivered: bundles.filter((b) => b.status === "DELIVERED").length,
    };
  }, [bundles, requests]);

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
            <b className="demand">{stats.needed}</b> still needed at {stats.shelters}{" "}
            {noun(stats.shelters, "shelter")}.
          </h1>
        )}
        {!loading && !empty && (
          <>
            <p className="sub">
              {stats.delivered} {noun(stats.delivered, "bundle")} delivered so far.
            </p>
            <p className="how">
              Donors add bundles and shelters post needs. A volunteer claims a bundle, delivers
              it, and the shelter's remaining need goes down.
            </p>
          </>
        )}

        <div className="cols">
          <section aria-labelledby="h-bundles">
            <h2 id="h-bundles">Bundles to pick up</h2>
            {!loading && bundles.length === 0 && (
              <p className="empty">No bundles yet. Add one and a volunteer can claim it.</p>
            )}
            <ul className="list">
              {sorted.map((b) => (
                <Bundle
                  key={b.id}
                  b={b}
                  me={me}
                  requests={requests}
                  bundles={bundles}
                  onAct={act}
                />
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
              {sortedRequests.map((r) => (
                <Need key={r.id} r={r} bundles={bundles} />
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
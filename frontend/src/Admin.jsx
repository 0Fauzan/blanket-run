import { useCallback, useEffect, useMemo, useState } from "react";

const API = import.meta.env.VITE_API_URL;
const STORE = "blanket-admin-key";

async function call(path, key, method = "GET", body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "x-admin-key": key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = res.status;
    throw err;
  }
  return data;
}

function Row({ it, isBundle, onSave, onDelete, onStatus }) {
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState({});
  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });

  function start() {
    setD({
      place: it.place, item: it.item, qty: it.qty,
      status: it.status, claimedBy: it.claimedBy || "",
    });
    setEditing(true);
  }

  async function save() {
    const ok = await onSave(it.id, {
      place: d.place, item: d.item, qty: Number(d.qty),
      ...(isBundle ? { status: d.status, claimedBy: d.claimedBy } : {}),
    });
    if (ok) setEditing(false);
  }

  if (editing) {
    return (
      <tr className="editing">
        <td><input value={d.item} onChange={set("item")} /></td>
        <td><input value={d.place} onChange={set("place")} /></td>
        <td><input className="qty-in" type="number" min="1" value={d.qty} onChange={set("qty")} /></td>
        {isBundle && (
          <td>
            <select value={d.status} onChange={set("status")}>
              <option value="OPEN">Open</option>
              <option value="CLAIMED">Claimed</option>
              <option value="DELIVERED">Delivered</option>
            </select>
            {d.status === "CLAIMED" && (
              <input placeholder="Volunteer name" value={d.claimedBy} onChange={set("claimedBy")} />
            )}
          </td>
        )}
        <td className="row-actions">
          <button className="btn primary sm" onClick={save}>Save</button>
          <button className="btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td>{it.item}</td>
      <td>{it.place}</td>
      <td>{it.qty}</td>
      {isBundle && (
        <td>
          <span className={`pill ${it.status.toLowerCase()}`}>{it.status.toLowerCase()}</span>
          {it.claimedBy ? ` ${it.claimedBy}` : ""}
        </td>
      )}
      <td className="row-actions">
        {isBundle && it.status === "CLAIMED" && (
          <>
            <button className="btn ghost sm" onClick={() => onStatus(it.id, "OPEN")}>Release claim</button>
            <button className="btn ghost sm" onClick={() => onStatus(it.id, "DELIVERED")}>Mark delivered</button>
          </>
        )}
        {isBundle && it.status === "DELIVERED" && (
          <button className="btn ghost sm" onClick={() => onStatus(it.id, "OPEN")}>Reopen</button>
        )}
        <button className="btn ghost sm" onClick={start}>Edit</button>
        <button className="btn danger sm" onClick={() => onDelete(it)}>Delete</button>
      </td>
    </tr>
  );
}

export default function Admin() {
  const [key, setKey] = useState(() => {
    try { return sessionStorage.getItem(STORE) || ""; } catch { return ""; }
  });
  const [keyInput, setKeyInput] = useState("");
  const [loginError, setLoginError] = useState("");
  const [bundles, setBundles] = useState([]);
  const [requests, setRequests] = useState([]);
  const [msg, setMsg] = useState(null);
  const [ask, setAsk] = useState(null);
  const [typed, setTyped] = useState("");

  function logout() {
    try { sessionStorage.removeItem(STORE); } catch { /* ignore */ }
    setKey("");
  }

  async function login(e) {
    e.preventDefault();
    try {
      await call("/admin/check", keyInput.trim());
      try { sessionStorage.setItem(STORE, keyInput.trim()); } catch { /* ignore */ }
      setKey(keyInput.trim());
      setKeyInput("");
      setLoginError("");
    } catch (err) {
      setLoginError(err.status === 401 ? "That key isn't right." : "Can't reach the server. Try again.");
    }
  }

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([call("/bundles"), call("/requests")]);
      setBundles(Array.isArray(b) ? b : []);
      setRequests(Array.isArray(r) ? r : []);
    } catch {
      setMsg({ text: "Can't reach the server.", bad: true });
    }
  }, []);

  useEffect(() => {
    if (!key) return;
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [key, load]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);

  async function run(fn, okText) {
    try {
      await fn();
      setMsg({ text: okText });
      load();
      return true;
    } catch (e) {
      if (e.status === 401) { logout(); return false; }
      setMsg({ text: e.message, bad: true });
      return false;
    }
  }

  const save = (id, body) => run(() => call(`/admin/items/${id}`, key, "PUT", body), "Changes saved");
  const setStatus = (id, status) => run(() => call(`/admin/items/${id}`, key, "PUT", { status }), "Status updated");

  const remove = (it) =>
    setAsk({
      text: `Delete ${it.qty} × ${it.item} at ${it.place}?`,
      run: () => run(() => call(`/admin/items/${it.id}`, key, "DELETE"), "Deleted"),
    });
  const clear = (scope, text, okText) =>
    setAsk({
      text,
      run: () => run(() => call("/admin/clear", key, "POST", { scope }), okText),
    });
  const resetAll = () =>
    setAsk({
      text: "This deletes every bundle and need. Type RESET to confirm.",
      word: "RESET",
      run: () => run(() => call("/admin/clear", key, "POST", { scope: "all" }), "Everything deleted"),
    });

  const counts = useMemo(() => {
    const c = { OPEN: 0, CLAIMED: 0, DELIVERED: 0 };
    bundles.forEach((b) => { c[b.status] = (c[b.status] || 0) + 1; });
    return c;
  }, [bundles]);

  if (!key) {
    return (
      <>
        <div className="stripes" aria-hidden="true" />
        <div className="wrap narrow-wrap">
          <h1 className="admin-title">Admin sign in</h1>
          <form className="panel" onSubmit={login}>
            <label>
              Admin key
              <input type="password" autoFocus value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
            </label>
            {loginError && <p className="alert" role="alert">{loginError}</p>}
            <div className="actions">
              <button className="btn primary" disabled={!keyInput.trim()}>Sign in</button>
              <a className="btn ghost" href="#">Back to site</a>
            </div>
          </form>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="stripes" aria-hidden="true" />
      <div className="wrap">
        <header className="top">
          <span className="brand">Blanket Run admin</span>
          <div className="actions">
            <a className="btn ghost sm" href="#">Back to site</a>
            <button className="btn ghost sm" onClick={logout}>Sign out</button>
          </div>
        </header>

        <div className="tiles">
          <div className="tile"><b>{counts.OPEN}</b> open</div>
          <div className="tile"><b>{counts.CLAIMED}</b> claimed</div>
          <div className="tile"><b>{counts.DELIVERED}</b> delivered</div>
          <div className="tile"><b>{requests.length}</b> shelter needs</div>
        </div>

        <div className="bulk">
          <button
            className="btn ghost sm"
            onClick={() => clear("delivered", "Delete all delivered bundles?", "Delivered bundles cleared")}
          >
            Clear delivered
          </button>
          <button
            className="btn ghost sm"
            onClick={() => clear("requests", "Delete all shelter needs?", "Shelter needs cleared")}
          >
            Delete all needs
          </button>
          <button className="btn danger sm" onClick={resetAll}>Reset everything</button>
        </div>

        <h2 className="admin-h">Bundles</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Item</th><th>Pickup point</th><th>Qty</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {bundles.length === 0 && (
                <tr><td colSpan="5" className="empty-cell">No bundles.</td></tr>
              )}
              {bundles.map((b) => (
                <Row key={b.id} it={b} isBundle onSave={save} onDelete={remove} onStatus={setStatus} />
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="admin-h">Shelter needs</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Item</th><th>Shelter</th><th>Qty</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {requests.length === 0 && (
                <tr><td colSpan="4" className="empty-cell">No needs posted.</td></tr>
              )}
              {requests.map((r) => (
                <Row key={r.id} it={r} isBundle={false} onSave={save} onDelete={remove} onStatus={setStatus} />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {ask && (
        <div className="confirm" role="alertdialog" aria-label="Confirm action">
          <p>{ask.text}</p>
          {ask.word && (
            <input
              autoFocus
              value={typed}
              placeholder={ask.word}
              onChange={(e) => setTyped(e.target.value)}
            />
          )}
          <div className="actions">
            <button
              className="btn danger sm"
              disabled={!!ask.word && typed !== ask.word}
              onClick={async () => {
                const go = ask.run;
                setAsk(null);
                setTyped("");
                await go();
              }}
            >
              Confirm
            </button>
            <button
              className="btn ghost sm"
              onClick={() => {
                setAsk(null);
                setTyped("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {msg && (
        <div className={`toast${msg.bad ? " bad" : ""}`} role="status">{msg.text}</div>
      )}
    </>
  );
}
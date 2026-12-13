import { FormEvent, useEffect, useState } from "react";
import { api, formatTime, type Device, type Session } from "../api";

export default function Sessions() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "",
    classId: "",
    className: "",
    siteId: "",
    deviceId: "",
  });

  async function load() {
    const [s, d] = await Promise.all([
      api.listSessions(),
      api.listDevices(),
    ]);
    setSessions(s.sessions);
    setDevices(d.devices);
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function onOpen(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.openSession({
        title: form.title,
        classId: form.classId || undefined,
        className: form.className || undefined,
        siteId: form.siteId || undefined,
        deviceId: form.deviceId || undefined,
      });
      setForm({ ...form, title: "" });
      setFlash("Session opened.");
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  async function closeSession(id: string) {
    setError(null);
    try {
      await api.closeSession(id);
      setFlash(`Closed ${id}`);
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  const openCount = sessions.filter((s) => s.status === "open").length;

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Sessions</h1>
          <p>
            Attendance windows that punches attach to when a recognition arrives.
          </p>
          <div className="stats-inline">
            <div>
              <strong>{openCount}</strong>
              open now
            </div>
            <div>
              <strong>{sessions.length}</strong>
              total
            </div>
          </div>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onOpen}>
        <h2>Open session</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="title">Title</label>
            <input
              id="title"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="classId">Class ID</label>
            <input
              id="classId"
              placeholder="optional"
              value={form.classId}
              onChange={(e) => setForm({ ...form, classId: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="className">Class name</label>
            <input
              id="className"
              value={form.className}
              onChange={(e) => setForm({ ...form, className: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="siteId">Site</label>
            <input
              id="siteId"
              value={form.siteId}
              onChange={(e) => setForm({ ...form, siteId: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="deviceId">Device</label>
            <select
              id="deviceId"
              value={form.deviceId}
              onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
            >
              <option value="">Any device</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button className="btn btn-primary" type="submit">
          Open session
        </button>
      </form>

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>Title</th>
              <th>Class</th>
              <th>Device</th>
              <th>Opened</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.title}
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {s.id}
                  </div>
                </td>
                <td>{s.className || s.classId || "All"}</td>
                <td>{s.deviceId || "any"}</td>
                <td>{formatTime(s.openedAt)}</td>
                <td>
                  <span
                    className={`badge ${s.status === "open" ? "ok" : "muted"}`}
                  >
                    {s.status}
                  </span>
                </td>
                <td>
                  {s.status === "open" && (
                    <button
                      className="btn btn-secondary"
                      type="button"
                      onClick={() => closeSession(s.id)}
                    >
                      Close
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

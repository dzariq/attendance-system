import { FormEvent, useEffect, useState } from "react";
import { api, formatTime, type Device } from "../api";

export default function Devices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    lanHost: "",
    siteId: "",
    deviceKey: "",
  });

  async function load() {
    const data = await api.listDevices();
    setDevices(data.devices);
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createDevice({
        name: form.name,
        lanHost: form.lanHost,
        siteId: form.siteId || undefined,
        deviceKey: form.deviceKey || undefined,
      });
      setForm({ name: "", lanHost: "", siteId: "", deviceKey: "" });
      setFlash("Device registered (mock LAN host).");
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  async function run(msg: string, fn: () => Promise<unknown>) {
    setError(null);
    try {
      const result = (await fn()) as { message?: string };
      setFlash(result.message || msg);
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  return (
    <main className="page">
      <div className="section-head">
        <div>
          <h1>Devices</h1>
          <p>
            Registry of VF-style terminals on the school LAN. Connector calls are
            stubbed — no real hardware required.
          </p>
        </div>
      </div>

      {flash && <div className="flash">{flash}</div>}
      {error && <div className="flash error">{error}</div>}

      <form className="panel" onSubmit={onCreate}>
        <h2>Register device</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="dname">Name</label>
            <input
              id="dname"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="dhost">LAN host</label>
            <input
              id="dhost"
              required
              placeholder="192.168.1.70"
              value={form.lanHost}
              onChange={(e) => setForm({ ...form, lanHost: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="dsite">Site</label>
            <input
              id="dsite"
              value={form.siteId}
              onChange={(e) => setForm({ ...form, siteId: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="dkey">Device key / SN</label>
            <input
              id="dkey"
              value={form.deviceKey}
              onChange={(e) => setForm({ ...form, deviceKey: e.target.value })}
            />
          </div>
        </div>
        <button className="btn btn-primary" type="submit">
          Register
        </button>
      </form>

      <div className="table-wrap" style={{ marginTop: "1.25rem" }}>
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>LAN</th>
              <th>Site</th>
              <th>Status</th>
              <th>Last seen</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.id}>
                <td>
                  {d.name}
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {d.id}
                  </div>
                </td>
                <td>
                  {d.lanHost}:{d.port}
                </td>
                <td>{d.siteId || "—"}</td>
                <td>
                  <span
                    className={`badge ${
                      d.status === "disabled" ? "muted" : "ok"
                    }`}
                  >
                    {d.status}
                  </span>
                </td>
                <td>{formatTime(d.lastSeenAt)}</td>
                <td>
                  <div className="row-actions">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Bootstrapped (stub).", () =>
                          api.bootstrapDevice(d.id),
                        )
                      }
                    >
                      Bootstrap
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Config pushed (stub).", () => api.pushConfig(d.id))
                      }
                    >
                      Push config
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Ping ok (stub).", () => api.pingDevice(d.id))
                      }
                    >
                      Ping
                    </button>
                    {d.status !== "disabled" && (
                      <button
                        className="btn btn-danger"
                        type="button"
                        onClick={() =>
                          run("Device disabled.", () =>
                            api.disableDevice(d.id),
                          )
                        }
                      >
                        Disable
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

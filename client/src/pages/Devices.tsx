import { FormEvent, useEffect, useState } from "react";
import { api, formatTime, type Device } from "../api";
import { useTenant } from "../tenant";

export default function Devices() {
  const tenant = useTenant();
  const [devices, setDevices] = useState<Device[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "VF105 Gate",
    lanHost: "192.168.0.250",
    port: "8080",
    siteId: "campus-lan",
    schoolId: "",
    classId: "",
    deviceKey: "",
    apiPassword: "password",
  });

  const classOptions = tenant.classes.filter(
    (c) => c.schoolId === (form.schoolId || tenant.schoolId),
  );

  async function load() {
    const data = await api.listDevices({
      schoolId: tenant.schoolId || undefined,
      classId: tenant.classId || undefined,
    });
    setDevices(data.devices);
    await tenant.refresh();
  }

  useEffect(() => {
    setForm((f) => ({
      ...f,
      schoolId: f.schoolId || tenant.schoolId,
      classId: f.classId || tenant.classId,
    }));
  }, [tenant.schoolId, tenant.classId]);

  useEffect(() => {
    if (!tenant.ready) return;
    load().catch((e) => setError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.ready, tenant.schoolId, tenant.classId]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createDevice({
        name: form.name,
        lanHost: form.lanHost,
        port: Number(form.port) || 8080,
        siteId: form.siteId || undefined,
        schoolId: form.schoolId,
        classId: form.classId,
        deviceKey: form.deviceKey || undefined,
        apiPassword: form.apiPassword || "password",
      });
      setForm({
        name: "",
        lanHost: "192.168.0.250",
        port: "8080",
        siteId: "",
        schoolId: tenant.schoolId,
        classId: tenant.classId,
        deviceKey: "",
        apiPassword: "password",
      });
      setFlash("Device registered for DejaOS :8080.");
      await load();
    } catch (err) {
      setError(String((err as Error).message));
    }
  }

  async function run(msg: string, fn: () => Promise<unknown>) {
    setError(null);
    try {
      const result = (await fn()) as { message?: string; ok?: boolean };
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
            Register VF105 terminals running the DejaOS access sample on{" "}
            <strong>:8080</strong> (not wiki Vbar :8060). Each device is tied to
            one school class. Connector talks LAN HTTP with the web login
            password.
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
              placeholder="192.168.0.250"
              value={form.lanHost}
              onChange={(e) => setForm({ ...form, lanHost: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="dport">Port</label>
            <input
              id="dport"
              required
              inputMode="numeric"
              value={form.port}
              onChange={(e) => setForm({ ...form, port: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="dpass">API / web password</label>
            <input
              id="dpass"
              type="password"
              autoComplete="off"
              placeholder="password"
              value={form.apiPassword}
              onChange={(e) =>
                setForm({ ...form, apiPassword: e.target.value })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="dschool">School</label>
            <select
              id="dschool"
              required
              value={form.schoolId}
              onChange={(e) =>
                setForm({ ...form, schoolId: e.target.value, classId: "" })
              }
            >
              <option value="">Select school</option>
              {tenant.schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="dclass">Class</label>
            <select
              id="dclass"
              required
              value={form.classId}
              onChange={(e) => setForm({ ...form, classId: e.target.value })}
            >
              <option value="">Select class</option>
              {classOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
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
              placeholder="Filled from Ping/Bootstrap SN if empty"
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
              <th>School / class</th>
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
                    {d.hasApiPassword ? " · api pass set" : ""}
                  </div>
                </td>
                <td>
                  {d.schoolName || d.schoolId || "—"}
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {d.className || d.classId || "unbound"}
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
                        run("Bootstrapped.", () => api.bootstrapDevice(d.id))
                      }
                    >
                      Bootstrap
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Config pushed.", () => api.pushConfig(d.id))
                      }
                    >
                      Push config
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => run("Ping ok.", () => api.pingDevice(d.id))}
                    >
                      Ping
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Records pulled.", () => api.pullRecords(d.id))
                      }
                    >
                      Pull records
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() =>
                        run("Users pulled into Students.", () =>
                          api.pullUsers(d.id),
                        )
                      }
                    >
                      Pull users
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => {
                        const next = window.prompt(
                          `API / web password for ${d.name}\n(must match device login at http://${d.lanHost}:${d.port}/)`,
                          "",
                        );
                        if (next == null) return;
                        run("API password updated.", () =>
                          api.updateDevice(d.id, { apiPassword: next }),
                        );
                      }}
                    >
                      Set password
                    </button>
                    {d.status !== "disabled" && (
                      <button
                        className="btn btn-ghost"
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
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={async () => {
                        const ok = window.confirm(
                          `Delete ${d.name} (${d.id}) from GateMark?\n\nThis removes the device, its local students, and its punches. The physical VF105 is unchanged.`,
                        );
                        if (!ok) return;
                        setError(null);
                        setFlash(null);
                        try {
                          const result = await api.deleteDevice(d.id);
                          setFlash(result.message || "Device deleted.");
                          await load();
                        } catch (err) {
                          setError(String((err as Error).message));
                        }
                      }}
                    >
                      Delete
                    </button>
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

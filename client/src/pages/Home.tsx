import { Link } from "react-router-dom";

export default function Home() {
  return (
    <main className="page">
      <section className="hero">
        <p className="hero-brand">GateMark</p>
        <h1>School gate attendance, face and passcode.</h1>
        <p>
          Configure students, open sessions, and review punches from VF105
          terminals on the school LAN — without leaving the admin desk.
        </p>
        <div className="hero-cta">
          <Link className="btn btn-primary" to="/students">
            Manage students
          </Link>
          <Link className="btn btn-secondary" to="/simulator">
            Simulate a punch
          </Link>
        </div>
      </section>
      <div className="hero-plane" aria-hidden="true" />
    </main>
  );
}

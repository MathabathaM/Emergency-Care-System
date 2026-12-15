"use client";
import { FormEvent, useState } from "react";
import Link from "next/link";
const API = process.env.NEXT_PUBLIC_API_URL || "/api";
export default function RequestHelp() {
  const [location, setLocation] = useState<{
    latitude: number;
    longitude: number;
    accuracyMeters: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [busy, setBusy] = useState(false);
  function locate() {
    setError("");
    if (!navigator.geolocation) {
      setError(
        "This device does not support location. Please call emergency services directly.",
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) =>
        setLocation({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracyMeters: p.coords.accuracy,
        }),
      () =>
        setError(
          "Location permission was not granted. Please call emergency services directly.",
        ),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!location) {
      setError("Share your location before requesting help.");
      return;
    }
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const r = await fetch(`${API}/cases`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          callbackNumber: String(f.get("phone")),
          symptoms: [String(f.get("symptoms"))],
          ...location,
          address: String(f.get("address") || ""),
          landmark: String(f.get("landmark") || ""),
          building: String(f.get("building") || ""),
          floor: String(f.get("floor") || ""),
          accessInstructions: String(f.get("access") || ""),
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || "Request could not be sent");
      setSubmitted(data.caseNumber);
    } catch (err) {
      const message =
        err instanceof TypeError
          ? `Cannot reach the API (${API}). Start the backend with pnpm start:dev and confirm http://localhost:4000/api/health.`
          : err instanceof Error
            ? err.message
            : "Could not connect to emergency service";
      setError(message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="requestPage">
      <header className="requestHeader">
        <Link href="/" className="brand">
          <span className="brandMark small">EC</span>
          <span>
            Emergency Care<small>COORDINATION</small>
          </span>
        </Link>
        <span>Emergency request</span>
      </header>
      {submitted ? (
        <section className="requestCard success">
          <div className="successIcon">✓</div>
          <span className="eyebrow">REQUEST RECEIVED</span>
          <h1>Help is being coordinated.</h1>
          <p>Your case number is</p>
          <strong className="caseNumber">{submitted}</strong>
          <p>
            Keep your phone available. The call centre may call to confirm your
            location and details.
          </p>
          <a className="outline" href="/request">
            Start another request
          </a>
        </section>
      ) : (
        <section className="requestCard">
          <span className="eyebrow">YOU DO NOT NEED AN ACCOUNT</span>
          <h1>Request emergency help</h1>
          <p>
            Share your location and a callback number. A dispatcher will review
            your request. This service does not diagnose or automatically choose
            care.
          </p>
          <button
            className={location ? "locationButton located" : "locationButton"}
            onClick={locate}
          >
            {location
              ? `✓ Location shared · ±${Math.round(location.accuracyMeters)} m`
              : "⌖ Share my current location"}
          </button>
          <form onSubmit={submit} className="requestForm">
            <label>
              Callback number *
              <input
                name="phone"
                type="tel"
                required
                minLength={7}
                placeholder="Number we can reach you on"
              />
            </label>
            <label>
              What is happening? *
              <select name="symptoms" required defaultValue="">
                <option value="" disabled>
                  Select information for the dispatcher
                </option>
                <option>Labour or pregnancy emergency</option>
                <option>Major injury</option>
                <option>Breathing difficulty</option>
                <option>Chest pain</option>
                <option>Other urgent concern</option>
              </select>
            </label>
            <label>
              Address
              <input name="address" placeholder="Street address" />
            </label>
            <div className="formGrid">
              <label>
                Landmark
                <input name="landmark" placeholder="Nearby landmark" />
              </label>
              <label>
                Building / floor
                <input name="building" placeholder="Building and floor" />
              </label>
            </div>
            <label>
              Access instructions
              <input
                name="access"
                placeholder="Gate, entrance, or other useful directions"
              />
            </label>
            <button className="primary full" disabled={busy || !location}>
              {busy ? "Sending request…" : "Request help now"}
            </button>
          </form>
          {error && <div className="errorBox">{error}</div>}
          <small className="disclaimer">
            Your request is sent directly to the emergency coordination service.
            Registration and medical aid details are not required.
          </small>
        </section>
      )}
    </main>
  );
}

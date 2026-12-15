"use client";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import DispatchMap from "./dispatch-map";

const API = process.env.NEXT_PUBLIC_API_URL || "/api";
const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL ||
  (API.startsWith("/") ? "http://localhost:4000" : API.replace(/\/api\/?$/, ""));
let sessionRefresh: Promise<any> | null = null;
function apiUnreachableMessage() {
  return `Cannot reach the API (${API}). Start the backend with pnpm start:dev and confirm http://localhost:4000/api/health.`;
}
async function fetchApi(path: string, options?: RequestInit) {
  try {
    return await fetch(`${API}${path}`, options);
  } catch (err) {
    if (err instanceof TypeError) throw new Error(apiUnreachableMessage());
    throw err;
  }
}
type CaseItem = {
  id: string;
  caseNumber: string;
  status: string;
  priority: string;
  owner: { displayName: string };
  callbackNumber?: string;
  symptoms?: string[];
  address?: string;
  landmark?: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationAt?: string;
  locationSharingActive?: boolean;
  ambulanceId?: string | null;
  arrivedAt?: string;
  createdAt: string;
  updatedAt: string;
  ambulance?: { id: string; callSign: string; status: string; lastLatitude?: number | null; lastLongitude?: number | null; lastLocationAt?: string | null; crewUserId?: string | null };
  hospital?: { id: string; name: string };
  preAlert?: {
    service: string;
    sentAt: string;
    acknowledgedAt?: string;
    escalationCount: number;
    receiver?: { displayName: string };
  };
};
type User = { id: string; displayName: string; role: string; hospitalId?: string; mfaEnabled?: boolean };
type Vehicle = {
  id: string;
  callSign: string;
  status: string;
  readinessConfirmedAt?: string | null;
  capability: string;
  equipment: string[];
  lastLatitude?: number | null;
  lastLongitude?: number | null;
  lastLocationAt?: string | null;
  crewUserId?: string | null;
};
function ago(date: string) {
  const sec = Math.max(
    0,
    Math.floor((Date.now() - new Date(date).getTime()) / 1000),
  );
  return sec < 60 ? `${sec}s ago` : `${Math.floor(sec / 60)}m ago`;
}
function homeTabForRole(role: string) {
  if (["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(role)) return "hospital";
  if (role === "CLINICAL_SUPERVISOR") return "dispatch";
  if (role === "SYSTEM_ADMIN") return "accounts";
  return "cases";
}
function getRoleNavigation(role: string, caseCount: number) {
  const security = { id: "security", label: "My security", icon: "◇" };
  if (role === "CALL_HANDLER") return { group: "CALL CENTRE", items: [
    { id: "cases", label: "Active cases", icon: "▦" },
    { id: "create", label: "Create emergency", icon: "＋" }, security,
  ] };
  if (role === "CLINICAL_SUPERVISOR") return { group: "DISPATCH", items: [
    { id: "dispatch", label: "Dispatch board", icon: "⌖" },
    { id: "cases", label: "All active cases", icon: "▦" }, security,
  ] };
  if (["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(role)) return { group: "HOSPITAL", items: [
    { id: "hospital", label: "Incoming patients", icon: "▤" }, security,
  ] };
  if (role === "AMBULANCE_CREW") return { group: "AMBULANCE CREW", items: [
    { id: "cases", label: "My assignments", icon: "▦" }, security,
  ] };
  if (role === "SYSTEM_ADMIN") return { group: "ADMINISTRATION", items: [
    { id: "accounts", label: "Staff accounts", icon: "♙" },
    { id: "cases", label: "Active cases", icon: "▦" },
    { id: "create", label: "Create emergency", icon: "＋" },
    { id: "dispatch", label: "Dispatch board", icon: "⌖" },
    { id: "hospital", label: "Hospital incoming", icon: "▤" }, security,
  ] };
  return { group: "WORKSPACE", items: [{ id: "cases", label: `Active cases${caseCount ? ` (${caseCount})` : ""}`, icon: "▦" }, security] };
}
async function call(path: string, token: string, options: RequestInit = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };
  let res = await fetchApi(path, {
    ...options,
    headers,
  });
  if (res.status === 401 && token && !path.startsWith("/auth/")) {
    try {
      if (!sessionRefresh) sessionRefresh = (async () => {
        const session = JSON.parse(localStorage.getItem("ecp_session") || "null");
        if (!session?.refreshToken) throw new Error("No refresh session");
        const renewed = await fetchApi("/auth/refresh", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: session.refreshToken }),
        });
        if (!renewed.ok) throw new Error("Refresh expired");
        const data = await renewed.json();
        localStorage.setItem("ecp_session", JSON.stringify({ token: data.accessToken, refreshToken: data.refreshToken, user: data.user }));
        window.dispatchEvent(new CustomEvent("ecp-session-refreshed", { detail: data }));
        return data;
      })();
      const data = await sessionRefresh;
      sessionRefresh = null;
      const retryHeaders = new Headers(headers);
      retryHeaders.set("Authorization", `Bearer ${data.accessToken}`);
      res = await fetchApi(path, { ...options, headers: retryHeaders });
    } catch (err) {
      sessionRefresh = null;
      if (err instanceof Error && err.message.includes("Cannot reach the API")) throw err;
      localStorage.removeItem("ecp_session");
      window.location.reload();
      throw new Error("Your session expired. Please sign in again.");
    }
  }
  const data = await res
    .json()
    .catch(() => ({ message: "Unexpected server response" }));
  if (!res.ok) throw new Error(data.message || "Request failed");
  return data;
}
export default function Home() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [login, setLogin] = useState({ displayName: "", password: "" });
  const [mfaCode, setMfaCode] = useState("");
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [hospitals, setHospitals] = useState<any[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [failedDeliveries, setFailedDeliveries] = useState<any[]>([]);
  const [trackedVehicles, setTrackedVehicles] = useState<Vehicle[]>([]);
  const [crewVehicle, setCrewVehicle] = useState<Vehicle | null>(null);
  const [sharingLocation, setSharingLocation] = useState(false);
  const [audioAlerts, setAudioAlerts] = useState(false);
  const locationWatcher = useRef<number | null>(null);
  const previousFailureCount = useRef(0);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [tab, setTab] = useState("cases");
  const [selected, setSelected] = useState<CaseItem | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [newCase, setNewCase] = useState(false);
  const [connected, setConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState("Not yet connected");
  const hospitalRole =
    !!user &&
    ["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(user.role);
  const dispatchRole = !!user && ["CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role);
  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const [c, v, h, m, f, tracked, mine] = await Promise.all([
        call(
          tab === "hospital" || hospitalRole ? "/hospitals/incoming" : "/cases",
          token,
        ),
        dispatchRole ? call("/cases/resources", token) : Promise.resolve([]),
        ["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN", "HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(user?.role || "")
          ? call("/hospitals", token)
          : Promise.resolve([]),
        dispatchRole ? call("/cases/metrics", token) : Promise.resolve(null),
        dispatchRole ? call("/cases/delivery-failures", token) : Promise.resolve([]),
        dispatchRole ? call("/ambulances/tracked", token) : Promise.resolve([]),
        user?.role === "AMBULANCE_CREW" ? call("/ambulances/mine", token) : Promise.resolve(null),
      ]);
      setCases(c);
      setVehicles(v);
      setHospitals(h);
      setMetrics(m);
      setFailedDeliveries(f);
      setTrackedVehicles(tracked);
      setCrewVehicle(mine);
      setError("");
      setLastUpdate(new Date().toLocaleTimeString());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reach the service");
    }
  }, [token, tab, hospitalRole, dispatchRole, user?.role]);
  useEffect(() => {
    const saved = localStorage.getItem("ecp_session");
    if (saved) {
      try {
        const s = JSON.parse(saved);
        setToken(s.token);
        setUser(s.user);
        setTab(homeTabForRole(s.user.role));
      } catch {
        localStorage.removeItem("ecp_session");
      }
    }
  }, []);
  useEffect(() => {
    if (audioAlerts && failedDeliveries.length > previousFailureCount.current) {
      const Context = window.AudioContext;
      if (Context) {
        const context = new Context();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 880;
        gain.gain.value = 0.12;
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.start(); oscillator.stop(context.currentTime + 0.35);
        oscillator.onended = () => void context.close();
      }
    }
    previousFailureCount.current = failedDeliveries.length;
  }, [audioAlerts, failedDeliveries.length]);
  useEffect(() => {
    const renew = (event: Event) => {
      const data = (event as CustomEvent).detail;
      if (data?.accessToken) { setToken(data.accessToken); setUser(data.user); }
    };
    window.addEventListener("ecp-session-refreshed", renew);
    return () => window.removeEventListener("ecp-session-refreshed", renew);
  }, []);
  useEffect(() => {
    if (!token) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [token, refresh]);
  useEffect(() => {
    if (!token) return;
    const socket = io(`${WS_BASE}/ops`, {
      auth: { token },
      transports: ["websocket"],
    });
    socket.on("connect", () => {
      setConnected(true);
      setLastUpdate(new Date().toLocaleTimeString());
      void refresh();
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("case.updated", () => void refresh());
    socket.on("hospital.incoming", () => void refresh());
    socket.on("crew.case.updated", () => void refresh());
    return () => {
      socket.disconnect();
      setConnected(false);
    };
  }, [token, refresh]);
  useEffect(() => {
    if (!token || !selected) return;
    call(`/cases/${selected.id}/timeline`, token)
      .then(setTimeline)
      .catch(() => setTimeline([]));
  }, [token, selected?.id, cases]);
  const sorted = useMemo(
    () =>
      [...cases].sort(
        (a, b) =>
          (({ IMMEDIATE: 0, URGENT: 1, ROUTINE: 2 })[
            a.priority as "IMMEDIATE"
          ] ?? 3) -
          ({ IMMEDIATE: 0, URGENT: 1, ROUTINE: 2 }[b.priority as "IMMEDIATE"] ??
            3),
      ),
    [cases],
  );
  async function submitLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
          const s = await call("/auth/login", "", {
        method: "POST",
        body: JSON.stringify({ ...login, ...(mfaCode ? { mfaCode } : {}) }),
      });
      setToken(s.accessToken);
      setUser(s.user);
      setTab(homeTabForRole(s.user.role));
      localStorage.setItem(
        "ecp_session",
        JSON.stringify({ token: s.accessToken, refreshToken: s.refreshToken, user: s.user }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  function signOut() {
    if (locationWatcher.current !== null) navigator.geolocation?.clearWatch(locationWatcher.current);
    locationWatcher.current = null;
    setSharingLocation(false);
    try {
      const session = JSON.parse(localStorage.getItem("ecp_session") || "null");
      if (session?.refreshToken)
        void call("/auth/logout", "", { method: "POST", body: JSON.stringify({ refreshToken: session.refreshToken }) });
    } catch { /* Drop an unreadable local session. */ }
    localStorage.removeItem("ecp_session");
    setToken("");
    setUser(null);
    setSelected(null);
    setTab("cases");
  }
  async function action(fn: () => Promise<any>, message: string) {
    setBusy(true);
    setError("");
    try {
      await fn();
      setNotice(message);
      await refresh();
      if (selected) {
        const latest = cases.find((c) => c.id === selected.id);
        if (latest) setSelected(latest);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }
  function startAmbulanceLocation(caseId: string) {
    if (!navigator.geolocation) { setError("This device does not provide location services"); return; }
    if (locationWatcher.current !== null) navigator.geolocation.clearWatch(locationWatcher.current);
    locationWatcher.current = navigator.geolocation.watchPosition(
      async (position) => {
        try {
          await call(`/cases/${caseId}/ambulance-location`, token, {
            method: "POST",
            body: JSON.stringify({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy, recordedAt: new Date(position.timestamp).toISOString() }),
          });
          setLastUpdate(new Date().toLocaleTimeString());
          setError("");
        } catch (e) {
          if (locationWatcher.current !== null) navigator.geolocation?.clearWatch(locationWatcher.current);
          locationWatcher.current = null; setSharingLocation(false);
          setError(e instanceof Error ? e.message : "Location update failed");
        }
      },
      (e) => {
        if (locationWatcher.current !== null) navigator.geolocation?.clearWatch(locationWatcher.current);
        locationWatcher.current = null; setSharingLocation(false);
        setError(`Location could not be read: ${e.message}`);
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 12000 },
    );
    setSharingLocation(true);
    setNotice("Ambulance location sharing started");
  }
  useEffect(() => () => {
    if (locationWatcher.current !== null) navigator.geolocation?.clearWatch(locationWatcher.current);
  }, []);
  if (!token || !user)
    return (
      <main className="loginPage">
        <section className="loginPanel">
          <div className="brandMark">EC</div>
          <div className="eyebrow">EMERGENCY COORDINATION PLATFORM</div>
          <h1>
            Good care starts
            <br />
            with a clear handover.
          </h1>
          <p className="muted">
            Sign in to coordinate emergency response and hospital readiness.
          </p>
          <form onSubmit={submitLogin} className="loginForm">
            <label>
              Staff name
              <input
                required
                value={login.displayName}
                onChange={(e) =>
                  setLogin({ ...login, displayName: e.target.value })
                }
                placeholder="Your staff name"
              />
            </label>
            <label>
              Password
              <input
                required
                type="password"
                value={login.password}
                onChange={(e) =>
                  setLogin({ ...login, password: e.target.value })
                }
                placeholder="Enter password"
              />
            </label>
            <label>
              Authenticator code <span className="muted">(if enabled)</span>
              <input inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="6-digit code" maxLength={6} />
            </label>
            <button className="primary full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in to workspace"}
            </button>
          </form>
          {error && <div className="errorBox">{error}</div>}
          <a className="patientLink" href="/request">
            Need emergency help? Request care without signing in →
          </a>
        </section>
        <aside className="loginAside">
          <span className="pulse"></span>
          <div>
            <div className="eyebrow light">LIVE COORDINATION</div>
            <h2>
              One response.
              <br />
              Connected teams.
            </h2>
            <p>
              From first call to clinical handover, every update stays with the
              case.
            </p>
          </div>
          <div className="asideFooter">SECURE OPERATIONS · JOHANNESBURG</div>
        </aside>
      </main>
    );
  const canDispatch = ["CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(user.role);
  const canCreateCase = ["CALL_HANDLER", "SYSTEM_ADMIN"].includes(user.role);
  const roleNavigation = getRoleNavigation(user.role, cases.length);
  const selectedFresh = selected
    ? cases.find((c) => c.id === selected.id) || selected
    : null;
  return (
    <main className="appShell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brandMark small">EC</span>
          <span>
            Emergency Care<small>COORDINATION</small>
          </span>
        </div>
        <div className="workspace">
          <span className="dot green"></span> Johannesburg control room
        </div>
        <nav>
          <div className="navGroup">{roleNavigation.group}</div>
          {roleNavigation.items.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? "navItem active" : "navItem"}
              onClick={() => {
                setTab(item.id);
                if (item.id === "create") setNewCase(true);
              }}
            >
              <span>{item.icon}</span> {item.label}
              {item.id === "cases" && <b>{cases.length || ""}</b>}
            </button>
          ))}
          <div className="navGroup lower">SYSTEM</div>
          <div className="connection">
            <span className={connected ? "dot green" : "dot offline"}></span>
            <div>
              {connected ? "Live updates connected" : "Polling for updates"}
              <small>Last successful update: {lastUpdate}</small>
            </div>
          </div>
        </nav>
        <div className="profile">
          <div className="avatar">
            {user.displayName
              .split(" ")
              .map((x) => x[0])
              .slice(0, 2)
              .join("")}
          </div>
          <div className="profileText">
            {user.displayName}
            <small>{user.role.replaceAll("_", " ")}</small>
          </div>
          <button className="iconBtn" title="Sign out" onClick={signOut}>
            ↪
          </button>
        </div>
      </aside>
      <section className="mainArea">
        <header className="topbar">
          <div>
            <div className="crumb">
              Operations <span>/</span>{" "}
              {tab === "cases"
                ? "Case queue"
                : tab === "dispatch"
                  ? "Dispatch"
                  : tab === "hospital" ? "Hospital incoming" : tab === "accounts" ? "Staff accounts" : tab === "create" ? "New emergency" : "Security"}
            </div>
            <h1>
              {tab === "cases"
                ? "Emergency case queue"
                : tab === "dispatch"
                  ? "Ambulance dispatch"
                  : tab === "hospital" ? "Hospital incoming" : tab === "accounts" ? "Staff accounts" : tab === "create" ? "Register an emergency" : "Account security"}
            </h1>
          </div>
          <div className="topActions">
            <span className="liveTag">
              <i /> LIVE
            </span>
            {dispatchRole && <button className="outline" aria-pressed={audioAlerts} onClick={() => setAudioAlerts(!audioAlerts)}>{audioAlerts ? "🔔 Sound on" : "🔕 Enable alerts"}</button>}
            <button className="outline" onClick={() => void refresh()}>
              ↻ <span>Refresh</span>
            </button>
            {canCreateCase && <button className="primary" onClick={() => { setTab("create"); setNewCase(true); }}>
              ＋ New emergency
            </button>}
          </div>
        </header>
        {error && <div className="errorBanner">{error}</div>}
        {notice && (
          <div className="notice" onClick={() => setNotice("")}>
            {notice} <button>×</button>
          </div>
        )}
        {tab === "security" && <SecuritySettings token={token} mfaEnabled={!!user.mfaEnabled} onAccessGranted={() => void refresh()} onChanged={(enabled) => {
          const updated = { ...user, mfaEnabled: enabled };
          setUser(updated);
          const saved = JSON.parse(localStorage.getItem("ecp_session") || "{}");
          localStorage.setItem("ecp_session", JSON.stringify({ ...saved, user: updated }));
        }} />}
        {tab === "accounts" && <UserAdministration token={token} hospitals={hospitals} />}
        {user.role === "AMBULANCE_CREW" && crewVehicle && tab === "cases" && <CrewReadiness token={token} vehicle={crewVehicle} onSaved={() => void refresh()} />}
        {tab === "create" && <section className="queueCard"><div className="cardHead"><div><h2>Register a new emergency</h2><p>Capture the caller’s request and add it to the live case queue.</p></div></div><button className="primary" onClick={() => setNewCase(true)}>＋ Open emergency form</button></section>}
        {!(["security", "accounts", "create"].includes(tab)) && user.role === "CALL_HANDLER" && <div className="metricRow threeMetrics">
          <div className="metric"><span>ACTIVE CASES</span><strong>{cases.length}</strong><small>Live from the case queue</small></div>
          <div className="metric"><span>AWAITING DISPATCH</span><strong>{cases.filter((c) => !c.ambulance).length}</strong><small>Not yet assigned an ambulance</small></div>
          <div className="metric"><span>IMMEDIATE PRIORITY</span><strong>{cases.filter((c) => c.priority === "IMMEDIATE").length}</strong><small>Highest urgency cases</small></div>
        </div>}
        {!(["security", "accounts", "create"].includes(tab)) && dispatchRole && <div className="metricRow">
          <div className="metric"><span>ACTIVE CASES</span><strong>{cases.length}</strong><small>Live from the case queue</small></div>
          <div className="metric"><span>UNASSIGNED</span><strong>{cases.filter((c) => !c.ambulance).length}</strong><small>Needs dispatch review</small></div>
          <div className="metric"><span>AVAILABLE VEHICLES</span><strong>{vehicles.filter((v) => v.status === "AVAILABLE").length}</strong><small>Readiness confirmed</small></div>
          <div className="metric"><span>HOSPITAL PRE-ALERTS</span><strong>{cases.filter((c) => c.preAlert && !c.preAlert.acknowledgedAt).length}</strong><small>Awaiting acknowledgement</small></div>
        </div>}
        {!(["security", "accounts", "create"].includes(tab)) && hospitalRole && <div className="metricRow threeMetrics">
          <div className="metric"><span>INCOMING PATIENTS</span><strong>{cases.length}</strong><small>Visible to this hospital</small></div>
          <div className="metric"><span>IMMEDIATE PRIORITY</span><strong>{cases.filter((c) => c.priority === "IMMEDIATE").length}</strong><small>Highest urgency</small></div>
          <div className="metric"><span>AT HOSPITAL</span><strong>{cases.filter((c) => c.status === "AT_HOSPITAL").length}</strong><small>Awaiting reception or handover</small></div>
        </div>}
        {tab === "dispatch" && dispatchRole && metrics && (
          <section className="opsDistribution">
            <div><span>Dispatch time, last 7 days</span><b>&lt;2 min {metrics.dispatchDelayDistribution.under2Minutes} · 2–5 min {metrics.dispatchDelayDistribution.between2And5Minutes} · &gt;5 min {metrics.dispatchDelayDistribution.over5Minutes}</b></div>
            <div><span>Cases still awaiting dispatch</span><b>{metrics.dispatchDelayDistribution.notYetDispatched}</b></div>
            <div><span>Unacknowledged notifications</span><b>{metrics.awaitingAcknowledgement}</b></div>
            {failedDeliveries.length > 0 && <div className="deliveryFailure"><span>Delivery failures</span><b>{failedDeliveries.length} require follow-up</b><small>{failedDeliveries.slice(0, 3).map((d) => `${d.emergencyCase.caseNumber}: ${d.failureReason}`).join(" · ")}</small></div>}
          </section>
        )}
        <div className="contentGrid" style={{ display: ["security", "accounts", "create"].includes(tab) ? "none" : undefined }}>
          <section className="queueCard">
            <div className="cardHead">
              <div>
                <h2>
                  {tab === "hospital" ? "Incoming patients" : "Active cases"}
                </h2>
                <p>
                  {tab === "hospital"
                    ? "Cases coordinated with receiving hospitals"
                    : "Prioritised by urgency · updates every 5 seconds"}
                </p>
              </div>
              <span className="countPill">{sorted.length} ACTIVE</span>
            </div>
            {tab === "dispatch" && <DispatchMap
              pickups={sorted.map((c) => ({ id: c.id, label: `${c.caseNumber} pickup`, latitude: c.latitude, longitude: c.longitude, freshness: c.locationAt, assignedVehicleId: c.ambulanceId ?? c.ambulance?.id }))}
              vehicles={trackedVehicles.map((v) => ({ id: v.id, label: v.callSign, latitude: v.lastLatitude, longitude: v.lastLongitude, freshness: v.lastLocationAt ?? undefined }))}
            />}
            {sorted.length === 0 ? (
              <div className="empty">
                <div className="emptyIcon">✓</div>
                <h3>No active emergency cases</h3>
                <p>
                  New requests will appear here as soon as they are submitted.
                </p>
                {canCreateCase && <button className="outline" onClick={() => { setTab("create"); setNewCase(true); }}>
                  Create first case
                </button>}
              </div>
            ) : (
              <div className="caseList">
                {sorted.map((c) => (
                  <button
                    key={c.id}
                    className={`caseRow ${selected?.id === c.id ? "selected" : ""}`}
                    onClick={() => setSelected(c)}
                  >
                    <div
                      className={`priorityBar ${c.priority.toLowerCase()}`}
                    />
                    <div className="caseMain">
                      <div className="caseTop">
                        <strong>{c.caseNumber}</strong>
                        <span
                          className={`priorityBadge ${c.priority.toLowerCase()}`}
                        >
                          {c.priority}
                        </span>
                        <span className="status">
                          {c.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <div className="caseSummary">
                        {c.symptoms?.join(", ") ||
                          "Emergency assistance requested"}{" "}
                        <span>·</span>{" "}
                        {c.address ||
                          c.landmark ||
                          (c.latitude != null && c.longitude != null
                            ? `${c.latitude.toFixed(3)}, ${c.longitude.toFixed(3)}`
                            : "Pickup point available to dispatch")}
                      </div>
                      <div className="caseMeta">
                        <span>◷ {ago(c.updatedAt)}</span>
                        <span>Owner: {c.owner.displayName}</span>
                        <span>
                          {c.ambulance?.callSign || "Awaiting ambulance"}
                        </span>
                      </div>
                    </div>
                    <span className="chevron">›</span>
                  </button>
                ))}
              </div>
            )}
          </section>
          <aside className="detailCard">
            {selectedFresh ? (
              <>
                <div className="detailHead">
                  <div>
                    <span className="eyebrow">CASE DETAIL</span>
                    <h2>{selectedFresh.caseNumber}</h2>
                  </div>
                  <button className="iconBtn" onClick={() => setSelected(null)}>
                    ×
                  </button>
                </div>
                <span
                  className={`priorityBadge ${selectedFresh.priority.toLowerCase()}`}
                >
                  {selectedFresh.priority} PRIORITY
                </span>
                <div className="detailSection">
                  <label>STATUS</label>
                  <strong>{selectedFresh.status.replaceAll("_", " ")}</strong>
                </div>
                {selectedFresh.callbackNumber && (
                  <div className="detailSection">
                    <label>CALLBACK</label>
                    <strong>{selectedFresh.callbackNumber}</strong>
                  </div>
                )}
                <div className="detailSection">
                  <label>PICKUP LOCATION</label>
                  <strong>
                    {selectedFresh.address ||
                      selectedFresh.landmark ||
                      "Pickup point shared with the response team"}
                  </strong>
                  {selectedFresh.latitude != null &&
                    selectedFresh.longitude != null && (
                      <small>
                        {selectedFresh.latitude.toFixed(5)},{" "}
                        {selectedFresh.longitude.toFixed(5)} · ±
                        {Math.round(selectedFresh.accuracyMeters || 0)} m
                        {selectedFresh.locationAt && Date.now() - new Date(selectedFresh.locationAt).getTime() > 120000 ? " · STALE" : " · current"}
                      </small>
                    )}
                  {canDispatch && selectedFresh.latitude != null && selectedFresh.longitude != null && selectedFresh.locationSharingActive && (
                    <button className="outline spaced" onClick={() => {
                      const input = window.prompt("Enter corrected latitude, longitude and accuracy in metres, separated by commas", `${selectedFresh.latitude}, ${selectedFresh.longitude}, ${Math.round(selectedFresh.accuracyMeters || 10)}`);
                      if (!input) return;
                      const [latitude, longitude, accuracyMeters] = input.split(",").map(Number);
                      if (![latitude, longitude, accuracyMeters].every(Number.isFinite)) { setError("Enter three numeric values: latitude, longitude, accuracy"); return; }
                      void action(() => call(`/cases/${selectedFresh.id}/location-correction`, token, { method: "POST", body: JSON.stringify({ latitude, longitude, accuracyMeters }) }), "Pickup location corrected and audited");
                    }}>Correct pickup pin</button>
                  )}
                  {!hospitalRole &&
                    selectedFresh.latitude != null &&
                    selectedFresh.longitude != null && (
                      <div className="caseMap">
                        <iframe
                          title={`Map to ${selectedFresh.caseNumber} pickup location`}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          src={`https://www.openstreetmap.org/export/embed.html?bbox=${selectedFresh.longitude - 0.01}%2C${selectedFresh.latitude - 0.01}%2C${selectedFresh.longitude + 0.01}%2C${selectedFresh.latitude + 0.01}&layer=mapnik&marker=${selectedFresh.latitude}%2C${selectedFresh.longitude}`}
                        />
                        <a
                          href={`https://www.openstreetmap.org/?mlat=${selectedFresh.latitude}&mlon=${selectedFresh.longitude}#map=16/${selectedFresh.latitude}/${selectedFresh.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open pickup location in OpenStreetMap
                        </a>
                      </div>
                    )}
                  {selectedFresh.locationAt &&
                    Date.now() - new Date(selectedFresh.locationAt).getTime() >
                      120000 && (
                      <small className="stale">
                        Location may be stale · last update{" "}
                        {ago(selectedFresh.locationAt)}
                      </small>
                    )}
                </div>
                <div className="detailSection">
                  <label>CASE OWNER</label>
                  <strong>{selectedFresh.owner.displayName}</strong>
                </div>
                {selectedFresh.ambulance && (
                  <div className="detailSection">
                    <label>ASSIGNED AMBULANCE</label>
                    <strong>{selectedFresh.ambulance.callSign}</strong>
                  </div>
                )}
                {selectedFresh.preAlert && (
                  <div className="alertBox">
                    <strong>
                      {selectedFresh.preAlert.escalationCount > 0
                        ? "Escalated to duty coordinator"
                        : selectedFresh.preAlert.acknowledgedAt
                          ? "Pre-alert acknowledged"
                          : "Hospital pre-alert"}
                    </strong>
                    <p>
                      {selectedFresh.preAlert.service}{" "}
                      {selectedFresh.preAlert.acknowledgedAt
                        ? "· received by " +
                          (selectedFresh.preAlert.receiver?.displayName ||
                            "hospital team")
                        : "· waiting for receiving team"}
                    </p>
                  </div>
                )}
                {canDispatch &&
                  !selectedFresh.ambulance &&
                  ["RECEIVED", "CALLBACK_CONFIRMED"].includes(
                    selectedFresh.status,
                  ) && (
                    <div className="detailAction">
                      <label>CALLBACK AND TRIAGE</label>
                      <p className="muted">
                        Confirm the callback and set priority before assigning a
                        crew.
                      </p>
                      <select id="priority">
                        <option value="IMMEDIATE">Immediate</option>
                        <option
                          value="URGENT"
                          selected={selectedFresh.priority === "URGENT"}
                        >
                          Urgent
                        </option>
                        <option value="ROUTINE">Routine</option>
                      </select>
                      <button
                        className="primary full"
                        disabled={busy}
                        onClick={() => {
                          const priority = (
                            document.getElementById(
                              "priority",
                            ) as HTMLSelectElement
                          ).value;
                          void action(
                            () =>
                              call(`/cases/${selectedFresh.id}/triage`, token, {
                                method: "POST",
                                body: JSON.stringify({ priority }),
                              }),
                            "Callback confirmed and case triaged",
                          );
                        }}
                      >
                        Confirm callback and triage
                      </button>
                    </div>
                  )}
                {canDispatch &&
                  !selectedFresh.ambulance &&
                  selectedFresh.status === "TRIAGED" && (
                    <div className="detailAction">
                      <label>ASSIGN AMBULANCE</label>
                      <select id="vehicle">
                        <option value="">Select available vehicle</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.callSign} · {v.capability}{v.equipment?.length ? ` · ${v.equipment.join(", ")}` : ""}
                          </option>
                        ))}
                      </select>
                      <select id="hospital">
                        <option value="">Select receiving hospital</option>
                        {hospitals.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                      <button
                        className="primary full"
                        disabled={busy || !vehicles.length}
                        onClick={() => {
                          const vehicle = (
                            document.getElementById(
                              "vehicle",
                            ) as HTMLSelectElement
                          ).value;
                          const hospital = (
                            document.getElementById(
                              "hospital",
                            ) as HTMLSelectElement
                          ).value;
                          if (vehicle && hospital)
                            void action(
                              () =>
                                call(
                                  `/cases/${selectedFresh.id}/dispatch`,
                                  token,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({
                                      ambulanceId: vehicle,
                                      hospitalId: hospital,
                                    }),
                                  },
                                ),
                              "Ambulance assignment recorded",
                            );
                        }}
                      >
                        Assign vehicle
                      </button>
                    </div>
                  )}
                {selectedFresh.preAlert &&
                  !selectedFresh.preAlert.acknowledgedAt &&
                  [
                    "CLINICIAN",
                    "HOSPITAL_RECEPTION",
                    "DUTY_COORDINATOR",
                    "SYSTEM_ADMIN",
                  ].includes(user.role) && (
                    <button
                      className="primary full spaced"
                      onClick={() => {
                        const name = window.prompt("Receiving clinician name");
                        if (name)
                          void action(
                            () =>
                              call(
                                `/cases/${selectedFresh.id}/pre-alert/acknowledge`,
                                token,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    receivingClinician: name,
                                  }),
                                },
                              ),
                            "Pre-alert acknowledged",
                          );
                      }}
                    >
                      Acknowledge pre-alert
                    </button>
                  )}
                {selectedFresh.status === "AT_HOSPITAL" &&
                  [
                    "HOSPITAL_RECEPTION",
                    "CLINICIAN",
                    "DUTY_COORDINATOR",
                    "SYSTEM_ADMIN",
                  ].includes(user.role) &&
                  !selectedFresh.arrivedAt && (
                    <button
                      className="primary full spaced"
                      onClick={() =>
                        void action(
                          () =>
                            call(`/cases/${selectedFresh.id}/arrival`, token, {
                              method: "POST",
                            }),
                          "Ambulance arrival recorded",
                        )
                      }
                    >
                      Record ambulance arrival
                    </button>
                  )}
                {selectedFresh.status === "AT_HOSPITAL" &&
                  selectedFresh.arrivedAt &&
                  selectedFresh.preAlert?.acknowledgedAt &&
                  ["CLINICIAN", "AMBULANCE_CREW", "SYSTEM_ADMIN"].includes(
                    user.role,
                  ) && (
                    <button
                      className="primary full spaced"
                      onClick={() => {
                        const name = window.prompt("Receiving clinician name");
                        if (name)
                          void action(
                            () =>
                              call(
                                `/cases/${selectedFresh.id}/handover`,
                                token,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    receivingClinician: name,
                                  }),
                                },
                              ),
                            "Clinical handover recorded",
                          );
                      }}
                    >
                      Record clinical handover
                    </button>
                  )}
                {user.role === "AMBULANCE_CREW" &&
                  selectedFresh.status === "ASSIGNED" && (
                    <div className="detailAction">
                      <label>CREW RESPONSE</label>
                      <button
                        className="primary full"
                        onClick={() =>
                          void action(
                            () =>
                              call(
                                `/cases/${selectedFresh.id}/dispatch-response`,
                                token,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    response: "ACCEPTED",
                                  }),
                                },
                              ),
                            "Assignment accepted",
                          )
                        }
                      >
                        Accept assignment
                      </button>
                      <button
                        className="outline full spaced"
                        onClick={() =>
                          void action(
                            () =>
                              call(
                                `/cases/${selectedFresh.id}/dispatch-response`,
                                token,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    response: "DECLINED",
                                  }),
                                },
                              ),
                            "Dispatch alerted to reassign",
                          )
                        }
                      >
                        Decline assignment
                      </button>
                    </div>
                  )}
                {user.role === "AMBULANCE_CREW" &&
                  selectedFresh.ambulance &&
                  [
                    "ACCEPTED",
                    "DEPARTED",
                    "AT_SCENE",
                    "ASSESSED",
                    "TRANSPORTING",
                  ].includes(selectedFresh.status) && (
                    <div className="detailAction">
                      <label>CREW STATUS UPDATE</label>
                      <select id="nextStatus">
                        <option value="">Select next status</option>
                        {(
                          {
                            ACCEPTED: ["DEPARTED"],
                            DEPARTED: ["AT_SCENE"],
                            AT_SCENE: ["ASSESSED"],
                            ASSESSED: ["TRANSPORTING"],
                            TRANSPORTING: ["AT_HOSPITAL"],
                          } as Record<string, string[]>
                        )[selectedFresh.status]?.map((s) => (
                          <option key={s} value={s}>
                            {s.replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                      <button
                        className="primary full"
                        onClick={() => {
                          const status = (
                            document.getElementById(
                              "nextStatus",
                            ) as HTMLSelectElement
                          ).value;
                          if (status)
                            void action(
                              () =>
                                call(
                                  `/cases/${selectedFresh.id}/status`,
                                  token,
                                  {
                                    method: "PATCH",
                                    body: JSON.stringify({ status }),
                                  },
                                ),
                              "Case status updated",
                            );
                        }}
                      >
                        Update status
                      </button>
                    </div>
                  )}
                {user.role === "AMBULANCE_CREW" && selectedFresh.ambulance && selectedFresh.status !== "CLOSED" && !sharingLocation && (
                  <button className="outline full spaced" onClick={() => startAmbulanceLocation(selectedFresh.id)}>Share ambulance GPS location</button>
                )}
                {user.role === "AMBULANCE_CREW" && sharingLocation && (
                  <button className="outline full spaced" onClick={() => { if (locationWatcher.current !== null) navigator.geolocation.clearWatch(locationWatcher.current); locationWatcher.current = null; setSharingLocation(false); }}>Stop location sharing</button>
                )}
                {canDispatch && selectedFresh.status === "HANDOVER_ACCEPTED" && (
                  <button className="primary full spaced" disabled={busy} onClick={() => void action(() => call(`/cases/${selectedFresh.id}/status`, token, { method: "PATCH", body: JSON.stringify({ status: "CLOSED" }) }), "Case closed; ambulance returned for readiness checks")}>Close reconciled case</button>
                )}
                {user.role === "AMBULANCE_CREW" &&
                  selectedFresh.ambulance &&
                  !selectedFresh.preAlert &&
                  [
                    "ACCEPTED",
                    "DEPARTED",
                    "AT_SCENE",
                    "ASSESSED",
                    "TRANSPORTING",
                  ].includes(selectedFresh.status) && (
                    <button
                      className="primary full spaced"
                      onClick={() => {
                        const service = window.prompt(
                          "Required service (for example maternity or trauma)",
                        );
                        if (service)
                          void action(
                            () =>
                              call(
                                `/cases/${selectedFresh.id}/pre-alert`,
                                token,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    service,
                                    urgency: selectedFresh.priority,
                                    supportNeeds:
                                      "Receiving team assessment requested",
                                  }),
                                },
                              ),
                            "Hospital pre-alert sent",
                          );
                      }}
                    >
                      Send hospital pre-alert
                    </button>
                  )}
                {user.role === "DUTY_COORDINATOR" && (
                  <div className="detailAction">
                    <label>CARE SPACE READINESS</label>
                    {hospitals
                      .flatMap((h) => h.wards || [])
                      .flatMap((w: any) => w.spaces || [])
                    .map((s: any) => (
                        <button
                          key={s.id}
                          className="outline full spaced"
                          onClick={() => {
                            const staff = window.prompt(
                              `Name the responsible staff member for ${s.name}`,
                            );
                            if (staff)
                              void action(
                                () =>
                                  call(
                                    `/hospitals/spaces/${s.id}/readiness`,
                                    token,
                                    {
                                      method: "PATCH",
                                      body: JSON.stringify({
                                        status: "READY",
                                        assignedStaffName: staff,
                                      }),
                                    },
                                  ),
                                "Staffed care space marked ready",
                              );
                          }}
                        >
                          {s.name}: {s.status.replaceAll("_", " ")}
                        </button>
                      ))}
                  </div>
                )}
                <div className="timeline">
                  <label>CASE TIMELINE · EVENT / UPLOAD TIME</label>
                  {timeline.length ? (
                    timeline.map((ev: any) => (
                      <div className="timelineItem" key={ev.id}>
                        <i />
                        <div>
                          <strong>{ev.description}</strong>
                          <small>
                            {new Date(ev.eventAt).toLocaleString()} · uploaded{" "}
                            {new Date(ev.uploadedAt).toLocaleTimeString()}
                          </small>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="muted">Loading case events…</p>
                  )}
                </div>
              </>
            ) : (
              <div className="detailEmpty">
                <div className="detailIcon">↗</div>
                <h3>Select a case</h3>
                <p>
                  {hospitalRole
                    ? "Choose an incoming patient to review details and update the hospital handover."
                    : canDispatch
                      ? "Choose a case to review its response details and coordinate an ambulance."
                      : "Choose a case to review caller information and follow its current status."}
                </p>
              </div>
            )}
          </aside>
        </div>
        <footer className="footer">
          <span>
            Emergency Care Platform <b>·</b> Operational MVP
          </span>
          <span>All times shown in local time · Data from live service</span>
        </footer>
      </section>
      {newCase && canCreateCase && (
        <div className="modalBackdrop" onClick={() => { setNewCase(false); if (tab === "create") setTab("cases"); }}>
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const input = {
                callbackNumber: String(f.get("phone")),
                symptoms: [String(f.get("symptoms"))],
                latitude: Number(f.get("lat")),
                longitude: Number(f.get("lng")),
                accuracyMeters: Number(f.get("accuracy")),
                address: String(f.get("address") || ""),
                landmark: String(f.get("landmark") || ""),
              };
              await action(
                () =>
                  call("/cases", "", {
                    method: "POST",
                    headers: { "Idempotency-Key": crypto.randomUUID() },
                    body: JSON.stringify(input),
                  }),
                "Emergency request created and case owner assigned",
              );
              setNewCase(false);
              if (tab === "create") setTab("cases");
            }}
          >
            <div className="modalHead">
              <div>
                <span className="eyebrow">NEW REQUEST</span>
                <h2>Register emergency case</h2>
              </div>
              <button
                type="button"
                className="iconBtn"
                onClick={() => { setNewCase(false); if (tab === "create") setTab("cases"); }}
              >
                ×
              </button>
            </div>
            <p className="muted">
              A caller can request help without registration, ID, or medical aid
              details.
            </p>
            <div className="formGrid">
              <label>
                Callback number *
                <input
                  name="phone"
                  required
                  minLength={7}
                  placeholder="e.g. 082 123 4567"
                />
              </label>
              <label>
                Presenting concern *
                <select name="symptoms" required>
                  <option value="">Select information for dispatcher</option>
                  <option>Labour or pregnancy emergency</option>
                  <option>Major injury</option>
                  <option>Breathing difficulty</option>
                  <option>Chest pain</option>
                  <option>Other urgent concern</option>
                </select>
              </label>
              <label>
                Latitude *
                <input
                  name="lat"
                  type="number"
                  step="any"
                  required
                  placeholder="-26.2041"
                />
              </label>
              <label>
                Longitude *
                <input
                  name="lng"
                  type="number"
                  step="any"
                  required
                  placeholder="28.0473"
                />
              </label>
              <label>
                GPS accuracy (metres) *
                <input
                  name="accuracy"
                  type="number"
                  min="0"
                  required
                  defaultValue="25"
                />
              </label>
              <label>
                Address or landmark
                <input
                  name="address"
                  placeholder="Street, building, nearby landmark"
                />
              </label>
            </div>
            <div className="modalFoot">
              <button
                type="button"
                className="outline"
                onClick={() => { setNewCase(false); if (tab === "create") setTab("cases"); }}
              >
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                Create case
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

function SecuritySettings({ token, mfaEnabled, onChanged, onAccessGranted }: { token: string; mfaEnabled: boolean; onChanged: (enabled: boolean) => void; onAccessGranted: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(path: string, body?: object) {
    setBusy(true); setError("");
    try { return await call(path, token, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) }); }
    catch (e) { setError(e instanceof Error ? e.message : "Security action failed"); return null; }
    finally { setBusy(false); }
  }
  return <section className="securityPanel">
    <span className="eyebrow">SIGN-IN PROTECTION</span>
    <h2>Authenticator app</h2>
    <p>Use a time-based one-time password app to require a second factor at sign-in. The secret is encrypted in the database. Access sessions expire after 15 minutes and refresh securely for up to seven days.</p>
    {mfaEnabled ? <>
      <p><b>MFA is enabled for this account.</b></p>
      <label>Enter current code to disable MFA <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} maxLength={6} /></label>
      <button className="outline" disabled={busy || code.length !== 6} onClick={async () => { const result = await run("/auth/mfa/disable", { code }); if (result) { onChanged(false); setCode(""); } }}>Disable authenticator</button>
    </> : <>
      {!setup ? <button className="primary" disabled={busy} onClick={async () => { const result = await run("/auth/mfa/setup"); if (result) setSetup(result); }}>Set up authenticator</button> : <>
        <p>Add this secret to your authenticator app, then enter its current six-digit code:</p>
        <code className="secretCode">{setup.secret}</code>
        <p><a href={setup.otpauthUrl}>Open authenticator setup link</a></p>
        <label>Authenticator code <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={6} /></label>
        <button className="primary" disabled={busy || code.length !== 6} onClick={async () => { const result = await run("/auth/mfa/confirm", { code }); if (result) { onChanged(true); setSetup(null); setCode(""); } }}>Confirm and enable MFA</button>
      </>}
    </>}
    <hr />
    <h3>Emergency break-glass access</h3>
    <p>For an urgent case outside your normal assignment, enter its case number and a reason. Access expires in 15 minutes and is logged for system-admin review.</p>
    <form className="breakGlassForm" onSubmit={async (event) => { event.preventDefault(); const result = await run("/cases/break-glass", { caseNumber, reason }); if (result) { setNotice(`Emergency access for ${result.caseNumber} expires at ${new Date(result.expiresAt).toLocaleTimeString()}; flagged for review.`); setCaseNumber(""); setReason(""); onAccessGranted(); } }}>
      <label>Case number<input required minLength={6} value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)} placeholder="EC-2026-000123" /></label>
      <label>Reason (10 characters minimum)<textarea required minLength={10} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button className="outline" disabled={busy}>Request 15-minute access</button>
    </form>
    {notice && <div className="notice">{notice}</div>}
    {error && <div className="errorBanner">{error}</div>}
  </section>;
}

const STAFF_ROLES = ["CALL_HANDLER", "CLINICAL_SUPERVISOR", "AMBULANCE_CREW", "HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER", "SYSTEM_ADMIN"];
function UserAdministration({ token, hospitals }: { token: string; hospitals: any[] }) {
  const [users, setUsers] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [form, setForm] = useState({ displayName: "", role: "CALL_HANDLER", password: "", hospitalId: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    try { const [accounts, items] = await Promise.all([call("/users", token), call("/audit/break-glass", token)]); setUsers(accounts); setReviews(items); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to load accounts"); }
  }, [token]);
  useEffect(() => { void reload(); }, [reload]);
  async function saveRole(id: string, role: string) {
    try { await call(`/users/${id}`, token, { method: "PATCH", body: JSON.stringify({ role }) }); setNotice("Account role updated"); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to update account"); }
  }
  async function create(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      await call("/users", token, { method: "POST", body: JSON.stringify({ ...form, hospitalId: form.hospitalId || undefined }) });
      setForm({ displayName: "", role: "CALL_HANDLER", password: "", hospitalId: "" });
      setNotice("Staff account created"); await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to create account"); }
    finally { setBusy(false); }
  }
  async function deactivate(id: string) {
    if (!window.confirm("Deactivate this account and revoke its active sessions?")) return;
    try { await call(`/users/${id}`, token, { method: "DELETE" }); setNotice("Account deactivated"); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to deactivate account"); }
  }
  async function reviewAccess(id: string) {
    const reviewNote = window.prompt("Review note (minimum 10 characters)");
    if (!reviewNote || reviewNote.trim().length < 10) return;
    try { await call(`/audit/break-glass/${id}/review`, token, { method: "PATCH", body: JSON.stringify({ reviewNote }) }); setNotice("Emergency access review recorded"); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to save review"); }
  }
  return <section className="userAdminPanel">
    <span className="eyebrow">SYSTEM ADMINISTRATION</span><h2>Staff accounts</h2>
    <p>Create staff sign-ins, change roles, and deactivate accounts. Passwords must be at least 12 characters with uppercase, lowercase, number, and symbol.</p>
    <form className="accountForm" onSubmit={create}>
      <label>Name<input required minLength={2} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
      <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{STAFF_ROLES.map((role) => <option key={role}>{role}</option>)}</select></label>
      <label>Hospital<select value={form.hospitalId} onChange={(e) => setForm({ ...form, hospitalId: e.target.value })}><option value="">No hospital</option>{hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
      <label>Temporary password<input required type="password" minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
      <button className="primary" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
    </form>
    {error && <div className="errorBanner">{error}</div>}{notice && <div className="notice">{notice}</div>}
    <table className="accountTable"><thead><tr><th>Name</th><th>Role</th><th>Hospital</th><th>MFA</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{users.map((u) => <tr key={u.id}><td>{u.displayName}</td><td><select disabled={!u.active} value={u.role} onChange={(e) => void saveRole(u.id, e.target.value)}>{STAFF_ROLES.map((role) => <option key={role}>{role}</option>)}</select></td><td>{hospitals.find((h) => h.id === u.hospitalId)?.name || "—"}</td><td>{u.mfaEnabled ? "Enabled" : "Off"}</td><td>{u.active ? "Active" : "Deactivated"}</td><td>{u.active && <button className="outline" onClick={() => void deactivate(u.id)}>Deactivate</button>}</td></tr>)}</tbody>
    </table>
    <h3>Break-glass review queue</h3>
    <table className="accountTable"><thead><tr><th>Case</th><th>Staff member</th><th>Reason</th><th>When</th><th>Review</th></tr></thead><tbody>{reviews.map((item) => <tr key={item.id}><td>{item.emergencyCase.caseNumber}</td><td>{item.user.displayName} · {item.user.role.replaceAll("_", " ")}</td><td>{item.reason}</td><td>{new Date(item.createdAt).toLocaleString()}</td><td>{item.reviewedAt ? `Reviewed: ${item.reviewNote}` : <button className="outline" onClick={() => void reviewAccess(item.id)}>Review</button>}</td></tr>)}</tbody></table>
  </section>;
}

function CrewReadiness({ token, vehicle, onSaved }: { token: string; vehicle: Vehicle; onSaved: () => void }) {
  const [checked, setChecked] = useState({ cleaned: false, restocked: false, ready: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (vehicle.status === "AVAILABLE") return null;
  return <section className="crewReadiness">
    <div><span className="eyebrow">VEHICLE READINESS</span><h3>{vehicle.callSign} · {vehicle.status.replaceAll("_", " ")}</h3><p>Confirm cleaning, restocking, and crew readiness before returning this ambulance to dispatch.</p></div>
    <div className="readinessChecks">{(["cleaned", "restocked", "ready"] as const).map((key) => <label key={key}><input type="checkbox" checked={checked[key]} onChange={(e) => setChecked({ ...checked, [key]: e.target.checked })} /> {key === "cleaned" ? "Cleaned" : key === "restocked" ? "Restocked" : "Crew ready"}</label>)}</div>
    <button className="primary" disabled={busy || !Object.values(checked).every(Boolean)} onClick={async () => {
      setBusy(true); setError("");
      try { await call(`/ambulances/${vehicle.id}/readiness`, token, { method: "PATCH", body: JSON.stringify({ status: "AVAILABLE", ...checked }) }); setChecked({ cleaned: false, restocked: false, ready: false }); onSaved(); }
      catch (e) { setError(e instanceof Error ? e.message : "Unable to update readiness"); }
      finally { setBusy(false); }
    }}>{busy ? "Saving…" : "Confirm available"}</button>
    {error && <small className="errorText">{error}</small>}
  </section>;
}

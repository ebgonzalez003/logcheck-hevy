/**
 * Single-page UI, served by the same handler locally and on Vercel.
 * No build step, no external assets: one HTML document with inline CSS/JS.
 */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LogCheck — QA for your Hevy log</title>
<meta name="description" content="LogCheck audits your Hevy workout history like a QA engineer: load jumps, lb/kg mix-ups, empty sets, routine drift and forgotten leg days — reported as pass / warn / fail with evidence. Read-only.">
<style>
  :root {
    --bg: #0b0f14; --panel: #121922; --panel-2: #182130; --line: #243145;
    --text: #e8eef6; --muted: #94a5ba; --accent: #a3e635; --accent-ink: #16220a;
    --fail: #f87171; --warn: #fbbf24; --info: #60a5fa; --pass: #34d399;
    --radius: 16px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  .wrap { max-width: 960px; margin: 0 auto; padding: 0 20px 64px; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 22px 0; }
  .logo { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 20px; letter-spacing: .2px; }
  .logo .mark {
    width: 34px; height: 34px; border-radius: 9px; background: var(--accent); color: var(--accent-ink);
    display: grid; place-items: center; font-size: 19px; font-weight: 900;
  }
  .tag { color: var(--muted); font-size: 13px; border: 1px solid var(--line); padding: 4px 10px; border-radius: 999px; }
  .hero { padding: 34px 0 8px; }
  .hero h1 { font-size: clamp(34px, 6vw, 54px); line-height: 1.05; margin: 0 0 14px; letter-spacing: -.5px; }
  .hero h1 .hl { color: var(--accent); }
  .hero p { color: var(--muted); font-size: 18px; max-width: 640px; margin: 0 0 26px; }
  .actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .btn {
    appearance: none; border: 1px solid var(--line); background: var(--panel-2); color: var(--text);
    padding: 12px 20px; border-radius: 12px; font-size: 15px; font-weight: 700; cursor: pointer;
    text-decoration: none; display: inline-block;
  }
  .btn:hover { border-color: var(--accent); }
  .btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
  .btn[aria-disabled="true"] { opacity: .45; pointer-events: none; }
  .note { color: var(--muted); font-size: 13.5px; margin-top: 12px; }
  .banner {
    display: none; margin-top: 18px; padding: 12px 16px; border-radius: 12px;
    border: 1px solid var(--warn); color: var(--warn); background: rgba(251,191,36,.08); font-size: 14.5px;
  }
  .banner.show { display: block; }
  section { margin-top: 44px; }
  h2 { font-size: 24px; margin: 0 0 6px; letter-spacing: -.3px; }
  .sub { color: var(--muted); margin: 0 0 18px; }
  .summary { display: grid; grid-template-columns: 190px 1fr; gap: 16px; }
  @media (max-width: 640px) { .summary { grid-template-columns: 1fr; } }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 20px; }
  .score-card { text-align: center; }
  .ring { position: relative; width: 132px; height: 132px; margin: 4px auto 10px; }
  .ring svg { transform: rotate(-90deg); }
  .ring .num {
    position: absolute; inset: 0; display: grid; place-items: center;
    font-size: 38px; font-weight: 800;
  }
  .grade { font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; font-size: 13px; }
  .grade.pass { color: var(--pass); } .grade.warn { color: var(--warn); } .grade.fail { color: var(--fail); }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
  .stat { background: var(--panel-2); border: 1px solid var(--line); border-radius: 12px; padding: 14px; }
  .stat .v { font-size: 24px; font-weight: 800; }
  .stat .k { color: var(--muted); font-size: 12.5px; text-transform: uppercase; letter-spacing: .8px; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .chip { padding: 4px 12px; border-radius: 999px; font-size: 13px; font-weight: 700; border: 1px solid var(--line); }
  .chip.fail { color: var(--fail); border-color: var(--fail); }
  .chip.warn { color: var(--warn); border-color: var(--warn); }
  .chip.info { color: var(--info); border-color: var(--info); }
  .chip.pass { color: var(--pass); border-color: var(--pass); }
  .group-title { display: flex; align-items: center; gap: 10px; margin: 28px 0 12px; font-size: 17px; font-weight: 800; }
  .dot { width: 10px; height: 10px; border-radius: 50%; }
  .dot.fail { background: var(--fail); } .dot.warn { background: var(--warn); } .dot.info { background: var(--info); }
  .finding { background: var(--panel); border: 1px solid var(--line); border-left: 4px solid var(--line); border-radius: 12px; padding: 16px 18px; margin-bottom: 10px; }
  .finding.fail { border-left-color: var(--fail); }
  .finding.warn { border-left-color: var(--warn); }
  .finding.info { border-left-color: var(--info); }
  .finding h3 { margin: 0 0 4px; font-size: 16px; }
  .finding .meta { color: var(--muted); font-size: 12.5px; text-transform: uppercase; letter-spacing: .7px; margin-bottom: 8px; }
  .finding p { margin: 6px 0; color: #c9d6e6; }
  .finding .fix { color: var(--muted); }
  .finding .fix strong { color: var(--accent); font-weight: 700; }
  .rules { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
  .rule { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
  .rule h3 { margin: 0 0 6px; font-size: 15.5px; }
  .rule p { margin: 0; color: var(--muted); font-size: 14px; }
  .privacy { border: 1px solid var(--accent); background: rgba(163,230,53,.06); border-radius: var(--radius); padding: 20px; }
  .privacy p { margin: 6px 0; color: #c9d6e6; }
  footer { margin-top: 52px; color: var(--muted); font-size: 13px; border-top: 1px solid var(--line); padding-top: 18px; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="logo"><span class="mark">✓</span> LogCheck</div>
    <span class="tag">Hevy Labs · Utility</span>
  </header>

  <div class="hero">
    <h1>QA for your <span class="hl">Hevy log</span>.</h1>
    <p>One wrong weight poisons every PR, chart and plateau call after it. LogCheck audits your
       workout history like a QA engineer — load jumps, lb/kg mix-ups, empty sets, routine drift,
       forgotten leg days — and reports <strong>pass / warn / fail</strong> with the evidence for every finding.</p>
    <div class="actions">
      <button class="btn primary" id="demo-btn" type="button">Try the demo</button>
      <a class="btn" id="connect-btn" href="/auth/login">Connect Hevy</a>
      <button class="btn hidden" id="logout-btn" type="button">Disconnect</button>
    </div>
    <p class="note" id="connect-note">Read-only access. LogCheck never modifies your Hevy account.</p>
    <div class="banner" id="banner" role="status"></div>
  </div>

  <section id="report" class="hidden" aria-live="polite">
    <h2 id="report-title">Audit report</h2>
    <p class="sub" id="report-sub"></p>
    <div class="summary">
      <div class="card score-card">
        <div class="ring">
          <svg width="132" height="132" viewBox="0 0 132 132">
            <circle cx="66" cy="66" r="58" fill="none" stroke="#243145" stroke-width="11"></circle>
            <circle id="ring-fg" cx="66" cy="66" r="58" fill="none" stroke="#a3e635" stroke-width="11"
                    stroke-linecap="round" stroke-dasharray="364.4" stroke-dashoffset="364.4"></circle>
          </svg>
          <div class="num" id="score-num">–</div>
        </div>
        <div class="grade" id="grade">–</div>
        <div class="note">log quality score / 100</div>
      </div>
      <div class="card">
        <div class="stats">
          <div class="stat"><div class="v" id="stat-checks">–</div><div class="k">checks passed</div></div>
          <div class="stat"><div class="v" id="stat-workouts">–</div><div class="k">workouts audited</div></div>
          <div class="stat"><div class="v" id="stat-range">–</div><div class="k">audit window</div></div>
        </div>
        <div class="chips" id="chips"></div>
        <p class="note" id="report-note"></p>
        <button class="btn hidden" id="window-btn" type="button"></button>
      </div>
    </div>
    <div id="findings"></div>
  </section>

  <section>
    <h2>What it checks</h2>
    <p class="sub">Nine deterministic rules. No black box: every finding shows the numbers that triggered it.</p>
    <div class="rules" id="rules"></div>
  </section>

  <section>
    <div class="privacy">
      <h2>Privacy, plainly</h2>
      <p><strong>Read-only.</strong> LogCheck requests only read scopes from Hevy and only ever sends GET requests. It cannot edit, delete or add anything to your account.</p>
      <p><strong>Nothing stored.</strong> Your workouts are fetched, audited in memory and returned to your browser. There is no database; your access token lives only in an encrypted, httpOnly cookie on your own device.</p>
      <p><strong>No training on your data.</strong> The audit is deterministic rules, not a model. Your data is never sold, shared or used to train anything.</p>
    </div>
  </section>

  <footer>
    LogCheck is an independent project built on the Hevy API for Hevy Labs. It is not affiliated with or endorsed by Hevy.
    Built by a QA Automation engineer who got tired of trusting his own log.
  </footer>
</div>

<script>
(function () {
  var RULES = [
    ["Load jump", "Top-set weight changed more than +50% or −33% (and at least 5 kg) versus the previous session of the same exercise. After a gap over 45 days it is info, not a warning."],
    ["lb/kg unit suspicion", "Load changed by almost exactly ×2.2046 or ×0.4536 — the classic pounds/kilograms mix-up."],
    ["Empty sets", "Sets logged with no reps, weight, distance or duration."],
    ["Incomplete session", "Sessions with a single exercise or almost no working sets — usually an accidental save."],
    ["Routine drift", "Routine exercises missing without equivalent replacements, or a session far shorter than planned. Swapping exercises is normal and only reported as info."],
    ["RPE not tracked", "RPE missing on almost every working set, so effort cannot be audited later."],
    ["Volume outlier", "Session volume far from the median for sessions with the same title."],
    ["Probable duplicate", "Two sessions with the same title starting within three hours of each other."],
    ["Leg day gap", "Days since the last session that included leg exercises."]
  ];
  var rulesEl = document.getElementById("rules");
  RULES.forEach(function (r) {
    var div = document.createElement("div");
    div.className = "rule";
    var h = document.createElement("h3"); h.textContent = r[0];
    var p = document.createElement("p"); p.textContent = r[1];
    div.appendChild(h); div.appendChild(p); rulesEl.appendChild(div);
  });

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var banner = document.getElementById("banner");
  function showBanner(msg) { banner.textContent = msg; banner.className = "banner show"; }

  var GRADE_COLORS = { pass: "#34d399", warn: "#fbbf24", fail: "#f87171" };

  function renderReport(data) {
    document.getElementById("report").className = "";
    var isDemo = data.source === "demo";
    document.getElementById("report-title").textContent =
      isDemo ? "Audit report — demo data" : "Audit report" + (data.username ? " — @" + data.username : "");
    var win = data.window || {};
    document.getElementById("report-sub").textContent = (isDemo
      ? "Synthetic history, intentionally messy, so every rule fires. Connect Hevy to audit your real log. "
      : "Audited just now. Nothing was stored. ") +
      (win.label ? "Window: " + win.label + "." : "");
    document.getElementById("score-num").textContent = data.score;
    var grade = document.getElementById("grade");
    grade.textContent = data.grade;
    grade.className = "grade " + data.grade;
    var ring = document.getElementById("ring-fg");
    ring.setAttribute("stroke", GRADE_COLORS[data.grade] || "#a3e635");
    ring.setAttribute("stroke-dashoffset", String(364.4 * (1 - data.score / 100)));
    document.getElementById("stat-checks").textContent = data.checksPassed + " / " + data.checksRun;
    document.getElementById("stat-range").textContent =
      data.dateRange && data.dateRange.from ? data.dateRange.from + " → " + data.dateRange.to : "—";
    document.getElementById("stat-workouts").textContent =
      data.workoutsAudited + (data.workoutsAvailable > data.workoutsAudited ? " / " + data.workoutsAvailable : "");
    document.getElementById("chips").innerHTML =
      '<span class="chip fail">' + data.counts.fail + " fail</span>" +
      '<span class="chip warn">' + data.counts.warn + " warn</span>" +
      '<span class="chip info">' + data.counts.info + " info</span>" +
      '<span class="chip pass">' + data.checksPassed + " checks clean</span>";
    var occ = data.occurrenceCounts || data.counts;
    var totalOcc = occ.fail + occ.warn + occ.info;
    var totalCards = data.counts.fail + data.counts.warn + data.counts.info;
    document.getElementById("report-note").textContent =
      totalCards + " grouped finding(s)" +
      (totalOcc > totalCards ? " covering " + totalOcc + " occurrence(s); repeats are grouped into one card each. " : ". ") +
      "Score: grouped findings cost points by severity, each rule is capped at 18 points, and the total is normalized by sessions audited — so repeated old noise cannot zero a long history.";
    var windowBtn = document.getElementById("window-btn");
    if (win.mode === "recent" && data.workoutsAvailable > data.workoutsAudited) {
      windowBtn.textContent = "Audit full history (" + data.workoutsAvailable + " workouts)";
      windowBtn.className = "btn";
      windowBtn.onclick = function () { loadReport(data.source, true); };
    } else if (win.mode === "all") {
      windowBtn.textContent = "Back to recent window (last 20 workouts / 56 days)";
      windowBtn.className = "btn";
      windowBtn.onclick = function () { loadReport(data.source, false); };
    } else {
      windowBtn.className = "btn hidden";
    }

    var groups = [
      ["fail", "Failures — fix these first"],
      ["warn", "Warnings — verify before trusting the trend"],
      ["info", "Info — worth knowing"]
    ];
    var html = "";
    groups.forEach(function (g) {
      var items = data.findings.filter(function (f) { return f.severity === g[0]; });
      if (!items.length) return;
      html += '<div class="group-title"><span class="dot ' + g[0] + '"></span>' + g[1] + " (" + items.length + ")</div>";
      items.forEach(function (f) {
        html += '<article class="finding ' + g[0] + '">' +
          "<h3>" + esc(f.title) + "</h3>" +
          '<div class="meta">' + esc(f.rule.replace(/-/g, " ")) +
            (f.occurrences > 1 ? " · ×" + f.occurrences + " occurrences (most recent shown" +
              (f.firstDate ? ", first " + esc(f.firstDate) : "") + ")" : "") +
            (f.date ? " · " + esc(f.date) : "") +
            (f.workoutTitle ? " · " + esc(f.workoutTitle) : "") + "</div>" +
          "<p>" + esc(f.evidence) + "</p>" +
          '<p class="fix"><strong>Fix:</strong> ' + esc(f.suggestion) + "</p>" +
          "</article>";
      });
    });
    if (!data.findings.length) {
      html = '<div class="group-title"><span class="dot" style="background:var(--pass)"></span>All checks passed. Your log is clean.</div>';
    }
    document.getElementById("findings").innerHTML = html;
  }

  function loadReport(source, all) {
    var url = (source === "demo" ? "/api/demo" : "/api/report") + (all ? "?window=all" : "");
    return fetch(url).then(function (r) { return r.json(); }).then(function (data) {
      renderReport(data);
    }).catch(function () { showBanner("Could not load the report. Please retry."); });
  }

  function loadDemo(scroll) {
    return loadReport("demo", false).then(function () {
      if (scroll) document.getElementById("report").scrollIntoView({ behavior: "smooth" });
    });
  }

  document.getElementById("demo-btn").addEventListener("click", function () { loadDemo(true); });
  document.getElementById("logout-btn").addEventListener("click", function () {
    fetch("/auth/logout", { method: "POST" }).then(function () { location.href = "/"; });
  });

  var params = new URLSearchParams(location.search);
  var errors = {
    oauth_not_configured: "Hevy connection is not configured on this deployment yet — the demo below is fully functional.",
    access_denied: "Hevy connection was cancelled. The demo below shows exactly what the report looks like.",
    state_mismatch: "The Hevy sign-in could not be verified (state mismatch). Please try connecting again.",
    token_exchange_failed: "Hevy sign-in failed during token exchange. Please try again."
  };
  if (errors[params.get("error")]) showBanner(errors[params.get("error")]);

  fetch("/api/health").then(function (r) { return r.json(); }).then(function (health) {
    if (!health.oauthConfigured) {
      var btn = document.getElementById("connect-btn");
      btn.setAttribute("aria-disabled", "true");
      document.getElementById("connect-note").textContent =
        "Hevy OAuth is not configured on this deployment yet, so Connect is disabled. The demo runs the full audit on synthetic data.";
    }
  }).catch(function () {});

  // If a session cookie exists, show the real report; otherwise show the demo
  // immediately so the product is visible without any sign-up.
  fetch("/api/report").then(function (r) {
    if (!r.ok) throw new Error("not connected");
    return r.json();
  }).then(function (data) {
    document.getElementById("logout-btn").className = "btn";
    document.getElementById("connect-btn").className = "btn hidden";
    renderReport(data);
  }).catch(function () { loadDemo(false); });
})();
</script>
</body>
</html>
`;

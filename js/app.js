// ============================================================================
// CampusEnergy - Application Router, Dashboard Renderer & Protected Views
// ============================================================================
(function () {
  const $ = (id) => document.getElementById(id);

  const numberFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
  const currencyFormat = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  });

  const appState = {
    route: "overview",
    authMode: "signin",
    selectedYear: 2026,
    source: "preview",
    buildings: [],
    rawReadings: [],
    mergedReadings: [],
    importedReport: null,
    importedReportId: null,
    importedReportOwnerId: null,
    importSaveStatus: "idle",
    savedReports: [],
    savedReportsOwnerId: null,
    tips: [],
    settings: {
      campus_name: "CampusEnergy",
      tariff_per_kwh: 8,
      co2_factor_kg_per_kwh: 0.82
    }
  };

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function showToast(message, isError = false) {
    const container = $("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " error" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }

  function formatNumber(val) {
    return numberFormat.format(Math.round(Number(val) || 0));
  }

  function formatCurrency(val) {
    return currencyFormat.format(Number(val) || 0);
  }

  // Merge public campus baseline readings with signed-in user's workspace overrides
  function mergeReadings(rawReadings) {
    const map = new Map();
    rawReadings.forEach((r) => {
      const key = `${r.building_id}:${r.month_num}`;
      const existing = map.get(key);
      if (!existing || r.recorded_by !== null) {
        map.set(key, r);
      }
    });
    return Array.from(map.values());
  }

  function buildMonthlyMatrix() {
    return window.CampusDB.MONTHS.map((monthName, idx) => {
      const monthNum = idx + 1;
      const monthRows = appState.mergedReadings.filter((r) => r.month_num === monthNum);
      const byBuilding = {};
      let total = 0;

      appState.buildings.forEach((b) => {
        const match = monthRows.find((r) => r.building_id === b.id);
        const kwh = match ? Number(match.kwh) : 0;
        byBuilding[b.id] = kwh;
        total += kwh;
      });

      return { monthNum, month: monthName, byBuilding, total };
    });
  }

  function getBuildingTotals() {
    return appState.buildings
      .map((b) => {
        const total = appState.mergedReadings
          .filter((r) => r.building_id === b.id)
          .reduce((sum, r) => sum + Number(r.kwh), 0);
        return { ...b, total };
      })
      .sort((a, b) => b.total - a.total);
  }

  function populateBuildingSelects() {
    const filterEl = $("buildingFilter");
    const manageEl = $("manageBuildingSelect");
    const previousFilter = filterEl.value || "All Buildings";
    const previousManage = manageEl.value;

    filterEl.innerHTML =
      '<option value="All Buildings">All Buildings</option>' +
      appState.buildings
        .map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
        .join("");

    if ([...filterEl.options].some((o) => o.value === previousFilter)) {
      filterEl.value = previousFilter;
    }

    manageEl.innerHTML = appState.buildings
      .map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`)
      .join("");

    if (previousManage && [...manageEl.options].some((o) => o.value === previousManage)) {
      manageEl.value = previousManage;
    }
  }

  function populateMonthSelect() {
    const monthEl = $("manageMonthSelect");
    if (monthEl.options.length > 0) return;
    monthEl.innerHTML = window.CampusDB.MONTHS.map(
      (name, idx) => `<option value="${idx + 1}">${name}</option>`
    ).join("");
  }

  // ==========================================================================
  // Dashboard Rendering
  // ==========================================================================
  function renderDashboard() {
    const imported = appState.importedReport;
    const matrix = imported
      ? (imported.monthly ? window.CampusDB.MONTHS.map((monthName, idx) => {
          const reading = (imported.monthly || []).find((row) => row.monthNum === idx + 1);
          return {
            monthNum: idx + 1,
            month: monthName,
            byBuilding: {},
            total: reading ? reading.consumptionKwh : 0
          };
        }) : [])
      : buildMonthlyMatrix();
    const totals = imported
      ? (imported.buildings || []).map((building, index) => ({
          id: index + 1,
          name: building.name,
          total: building.annualKwh
        })).sort((a, b) => b.total - a.total)
      : getBuildingTotals();
    const buildingTotal = imported && imported.buildingTotalKwh !== null
      ? imported.buildingTotalKwh
      : totals.reduce((sum, b) => sum + b.total, 0);
    const grandTotal = imported && imported.monthlyTotalKwh !== null
      ? imported.monthlyTotalKwh
      : buildingTotal;
    const highest = totals[0] || { name: "—", total: 0 };

    const selectedFilter = imported ? "All Buildings" : $("buildingFilter").value;
    const price = Math.max(0, Number($("priceInput").value) || 0);
    const co2Factor = Number(appState.settings.co2_factor_kg_per_kwh ?? 0.82);

    // KPI Cards
    $("totalKpi").textContent = formatNumber(grandTotal);
    $("buildingKpi").textContent = highest.name;
    $("buildingCaption").textContent = imported && !totals.length
      ? "Building data not supplied"
      : `${formatNumber(highest.total)} kWh annually`;

    const peakMonthRow = matrix.length
      ? matrix.reduce((best, row) => (row.total > best.total ? row : best), { month: "—", total: 0 })
      : { month: "—", total: 0 };
    $("peakKpi").textContent = peakMonthRow.month;
    $("peakCaption").textContent = matrix.length
      ? `${formatNumber(peakMonthRow.total)} kWh`
      : "Monthly data not supplied";
    $("co2Kpi").textContent = formatNumber(grandTotal * co2Factor);
    $("co2Caption").textContent = `Estimated annual emissions (${co2Factor} kg CO2/kWh)`;

    const rows = matrix.map((row) => ({
      month: row.month,
      consumption: selectedFilter === "All Buildings" ? row.total : (row.byBuilding[Number(selectedFilter)] || 0)
    }));

    const selectedBuilding = appState.buildings.find((b) => String(b.id) === selectedFilter);
    const selectedLabel = selectedBuilding ? selectedBuilding.name : "All Buildings";

    renderMonthlyChart(rows);
    renderMonthlyTable(rows, price);
    renderBuildingComparison(totals, buildingTotal);
    renderInsights(rows, totals, grandTotal, selectedLabel, buildingTotal);
    renderTips();
  }

  function renderMonthlyChart(rows) {
    const svg = $("monthlyChart");
    if (!rows.length) {
      svg.innerHTML = '<text class="chart-empty" x="380" y="140" text-anchor="middle">Monthly campus data was not included in the selected files.</text>';
      return;
    }

    const width = 760;
    const height = 280;
    const left = 64;
    const right = 22;
    const top = 20;
    const bottom = 44;
    const chartHeight = height - top - bottom;
    const chartWidth = width - left - right;
    const maximum = Math.max(1, ...rows.map((row) => row.consumption));
    const x = (index) => left + (rows.length === 1 ? chartWidth / 2 : (index / (rows.length - 1)) * chartWidth);
    const y = (value) => top + chartHeight - (value / maximum) * chartHeight;
    const points = rows.map((row, index) => `${x(index)},${y(row.consumption)}`).join(" ");
    const grid = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      const value = maximum * fraction;
      const lineY = y(value);
      return `
        <line class="chart-gridline" x1="${left}" y1="${lineY}" x2="${width - right}" y2="${lineY}"></line>
        <text class="chart-axis-label" x="${left - 8}" y="${lineY + 4}" text-anchor="end">${formatNumber(value)}</text>`;
    }).join("");
    const labels = rows.map((row, index) => `
      <text class="chart-month-label" x="${x(index)}" y="${height - 14}" text-anchor="middle">${escapeHtml(row.month.slice(0, 3))}</text>
      <circle class="chart-point" cx="${x(index)}" cy="${y(row.consumption)}" r="4">
        <title>${escapeHtml(row.month)}: ${formatNumber(row.consumption)} kWh</title>
      </circle>`).join("");

    svg.innerHTML = `
      <title>Monthly electricity consumption</title>
      ${grid}
      <polyline class="chart-line" points="${points}"></polyline>
      ${labels}`;
  }

  function renderMonthlyTable(rows, price) {
    if (!rows.length) {
      $("monthlyTable").innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted);">Monthly campus data was not included in the selected CSV files.</td></tr>';
      $("monthlyFooter").innerHTML = "";
      return;
    }

    const peak = Math.max(0, ...rows.map((r) => r.consumption));
    let previous = null;
    let total = 0;

    $("monthlyTable").innerHTML = rows
      .map((row) => {
        const value = row.consumption;
        total += value;

        const change =
          previous === null || previous === 0 ? null : ((value - previous) / previous) * 100;

        let badge = '<span class="trend-badge neutral">—</span>';
        let changeText = "—";

        if (change !== null) {
          const up = change > 0;
          const down = change < 0;
          badge = `<span class="trend-badge ${up ? "increase" : down ? "decrease" : "neutral"}">${
            up ? "▲ Increase" : down ? "▼ Decrease" : "No change"
          }</span>`;
          changeText = `${change > 0 ? "+" : ""}${change.toFixed(1)}%`;
        }

        const isPeak = peak > 0 && value === peak;
        previous = value;

        return `
          <tr class="${isPeak ? "peak-row" : ""}">
            <td>${escapeHtml(row.month)}</td>
            <td class="amount">${formatNumber(value)}</td>
            <td>${changeText}</td>
            <td>${badge}</td>
            <td class="amount">${formatCurrency(value * price)}</td>
          </tr>`;
      })
      .join("");

    $("monthlyFooter").innerHTML = `
      <tr>
        <td>Total</td>
        <td>${formatNumber(total)}</td>
        <td>—</td>
        <td>—</td>
        <td>${formatCurrency(total * price)}</td>
      </tr>`;
  }

  function renderBuildingComparison(totals, grandTotal) {
    if (!totals.length) {
      $("buildingList").innerHTML = '<p style="color:var(--muted);">No buildings found.</p>';
      return;
    }

    $("buildingList").innerHTML = totals
      .map((building, index) => {
        const share = grandTotal ? (building.total / grandTotal) * 100 : 0;
        return `
          <div class="building-item">
            <div class="building-info">
              <span class="building-name">${index + 1}. ${escapeHtml(building.name)}</span>
              <span class="building-number">${formatNumber(building.total)} kWh · ${share.toFixed(1)}%</span>
            </div>
            <div class="progress-track"
                 role="progressbar"
                 aria-label="${escapeHtml(building.name)} share of electricity"
                 aria-valuenow="${share.toFixed(1)}"
                 aria-valuemin="0"
                 aria-valuemax="100">
              <div class="progress-fill" style="width:${share}%"></div>
            </div>
          </div>`;
      })
      .join("");
  }

  function renderInsights(rows, totals, grandTotal, selectedLabel, buildingGrandTotal = grandTotal) {
    if (!rows.length) {
      $("insightsGrid").innerHTML = `
        <article class="card insight-card">
          <p class="insight-label">Monthly analysis unavailable</p>
          <p class="insight-description">Select a campus monthly totals CSV to see monthly trends and savings estimates.</p>
        </article>`;
      return;
    }

    const selectedTotal = rows.reduce((sum, row) => sum + row.consumption, 0);
    const top = totals[0] || { name: "—", total: 0 };
    const topShare = buildingGrandTotal ? (top.total / buildingGrandTotal) * 100 : 0;

    const summerRows = rows.slice(3, 6);
    const summerAverage = summerRows.reduce((sum, row) => sum + row.consumption, 0) / 3;
    const yearlyAverage = selectedTotal / 12;
    const summerRise = yearlyAverage ? ((summerAverage - yearlyAverage) / yearlyAverage) * 100 : 0;
    const potentialSaving = selectedTotal * 0.1;

    const summerText =
      summerRise >= 0
        ? `Usage in April to June is ${summerRise.toFixed(1)}% higher than the monthly average.`
        : `Usage in April to June is ${Math.abs(summerRise).toFixed(1)}% lower than the monthly average.`;

    const shareText =
      selectedLabel === "All Buildings"
        ? `${escapeHtml(top.name)} uses ${topShare.toFixed(1)}% of total campus electricity.`
        : `${escapeHtml(selectedLabel)} accounts for ${(grandTotal ? (selectedTotal / grandTotal) * 100 : 0).toFixed(1)}% of total campus electricity.`;

    const highestUsageCard = totals.length
      ? `<article class="card insight-card">
        <p class="insight-label">Highest Usage</p>
        <div class="insight-value">${selectedLabel === "All Buildings" ? `${topShare.toFixed(1)}%` : `${formatNumber(selectedTotal)} kWh`}</div>
        <p class="insight-description">${selectedLabel === "All Buildings" ? shareText : `${escapeHtml(selectedLabel)} total across the year.`}</p>
      </article>`
      : `<article class="card insight-card">
        <p class="insight-label">Building comparison unavailable</p>
        <p class="insight-description">Select a building annual totals CSV to compare usage across buildings.</p>
      </article>`;

    $("insightsGrid").innerHTML = `${highestUsageCard}
      <article class="card insight-card">
        <p class="insight-label">Summer Consumption</p>
        <div class="insight-value">${(summerRise >= 0 ? "+" : "") + summerRise.toFixed(1)}%</div>
        <p class="insight-description">${summerText}</p>
      </article>
      <article class="card insight-card">
        <p class="insight-label">Potential Energy Saving</p>
        <div class="insight-value">${formatNumber(potentialSaving)} kWh</div>
        <p class="insight-description">A 10% reduction in ${selectedLabel === "All Buildings" ? "campus" : escapeHtml(selectedLabel)} consumption could save approximately ${formatNumber(potentialSaving)} kWh annually.</p>
      </article>`;
  }

  function renderTips() {
    $("tipsGrid").innerHTML = appState.tips
      .map(
        (tip) => `
        <article class="card tip-card">
          <span class="tip-icon">${escapeHtml(tip.icon || "⚡")}</span>
          <div>
            <h3>${escapeHtml(tip.title)}</h3>
            <p>${escapeHtml(tip.description)}</p>
          </div>
        </article>`
      )
      .join("");
  }

  // ==========================================================================
  // Protected Manage & Settings Rendering
  // ==========================================================================
  function renderManageView() {
    const authState = window.CampusAuth.getState();
    const userId = authState.user?.id;
    const isAdmin = window.CampusAuth.isAdmin();

    // Custom buildings owned by this user
    const customBuildings = appState.buildings.filter((b) => b.owner_id === userId || (isAdmin && !b.is_public));
    $("customBuildingsList").innerHTML = customBuildings.length
      ? customBuildings
          .map(
            (b) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:8px;">
              <span><strong>${escapeHtml(b.name)}</strong> · ${escapeHtml(b.category)}</span>
              <button type="button" class="danger-btn" data-delete-building="${b.id}">Delete</button>
            </div>`
          )
          .join("")
      : '<p style="color:var(--muted);">No custom buildings added yet.</p>';

    // Readings table
    const buildingById = new Map(appState.buildings.map((b) => [b.id, b]));
    const sorted = appState.rawReadings
      .slice()
      .sort((a, b) => a.month_num - b.month_num || a.building_id - b.building_id);

    $("manageReadingsTable").innerHTML = sorted.length
      ? sorted
          .map((r) => {
            const bName = buildingById.get(r.building_id)?.name || `Building #${r.building_id}`;
            const isOwn = r.recorded_by && r.recorded_by === userId;
            const canDelete = isOwn || isAdmin;
            const scopeBadge = isOwn
              ? '<span class="scope-badge scope-personal">My Workspace</span>'
              : '<span class="scope-badge scope-campus">Campus Baseline</span>';

            return `
              <tr>
                <td>${r.reading_year}</td>
                <td>${escapeHtml(r.month_name)}</td>
                <td>${escapeHtml(bName)}</td>
                <td class="amount">${formatNumber(r.kwh)}</td>
                <td>${scopeBadge}</td>
                <td>${escapeHtml(r.notes || "—")}</td>
                <td style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="mini-btn"
                    data-edit-reading="${r.id}"
                    data-building="${r.building_id}"
                    data-year="${r.reading_year}"
                    data-month="${r.month_num}"
                    data-kwh="${r.kwh}"
                    data-public="${r.is_public ? "true" : "false"}"
                    data-notes="${escapeHtml(r.notes || "")}">Edit</button>
                  ${canDelete ? `<button type="button" class="danger-btn" data-delete-reading="${r.id}">Delete</button>` : ""}
                </td>
              </tr>`;
          })
          .join("")
      : '<tr><td colspan="7" style="text-align:center;color:var(--muted);">No readings recorded for this year yet.</td></tr>';
  }

  function renderSettingsView() {
    const authState = window.CampusAuth.getState();
    $("settingsCampusName").value = appState.settings.campus_name || "CampusEnergy";
    $("settingsTariff").value = appState.settings.tariff_per_kwh ?? 8;
    $("settingsCo2").value = appState.settings.co2_factor_kg_per_kwh ?? 0.82;

    $("profileEmail").value = authState.user?.email || "";
    $("profileName").value = authState.profile?.display_name || "";
    $("profileRole").value = authState.profile?.role || "member";
  }

  // ==========================================================================
  // Router & Auth UI Sync
  // ==========================================================================
  function parseRouteFromHash() {
    const hash = window.location.hash || "#/overview";
    if (hash.startsWith("#/")) {
      return hash.slice(2).split("?")[0] || "overview";
    }
    return "overview";
  }

  function navigateTo(routeName) {
    window.location.hash = `#/${routeName}`;
  }

  function applyRoute(requestedRoute) {
    let route = requestedRoute || parseRouteFromHash();
    if (!window.CampusAuth.isProtectedRoute(route) && route !== "login") {
      route = "overview";
    }

    // Enforce Protected Route Guard across ALL app routes
    if (!window.CampusAuth.isAuthenticated()) {
      if (window.CampusAuth.isProtectedRoute(route)) {
        window.CampusAuth.requireAuth(route);
        const routeNames = {
          overview: "Dashboard",
          manage: "Manage Data",
          settings: "Settings"
        };
        $("authRedirectNotice").textContent = `Authorized access only — please sign in to view "${routeNames[route] || "CampusEnergy"}".`;
        $("authRedirectNotice").classList.remove("hidden");
        route = "login";
        if (window.location.hash !== "#/login") {
          history.replaceState(null, "", "#/login");
        }
      } else if (route !== "login") {
        $("authRedirectNotice").classList.add("hidden");
      }
    } else if (route === "login") {
      route = window.CampusAuth.consumeIntendedRoute();
      history.replaceState(null, "", `#/${route}`);
      $("authRedirectNotice").classList.add("hidden");
    } else {
      $("authRedirectNotice").classList.add("hidden");
    }

    appState.route = route;

    $("view-dashboard").classList.toggle("hidden", route !== "overview");
    $("view-login").classList.toggle("hidden", route !== "login");
    $("view-manage").classList.toggle("hidden", route !== "manage");
    $("view-settings").classList.toggle("hidden", route !== "settings");

    document.querySelectorAll("[data-route]").forEach((link) => {
      link.classList.toggle("active", link.dataset.route === route);
    });

    if (route === "manage") renderManageView();
    if (route === "settings") renderSettingsView();
    if (route === "overview") renderDashboard();
  }

  function syncNavbarAndStatus() {
    const connected = window.CampusDB.isConfigured();
    const authState = window.CampusAuth.getState();

    $("setupBanner").classList.toggle("hidden", connected);

    $("dataSourceNote").textContent = appState.importedReport
      ? appState.importedReportId
        ? "Showing a saved private Supabase report. The source data has no year or per-building monthly readings."
        : "Imported report is local until saved. The source data has no year or per-building monthly readings."
      : connected
      ? "Connected to Supabase Postgres · Realtime active."
      : "Showing local preview data. Connect Supabase to persist changes.";

    const loggedIn = Boolean(authState.user);
    $("navLinks").classList.toggle("hidden", !loggedIn);
    $("userChip").classList.toggle("hidden", !loggedIn);
    $("loginNavBtn").classList.toggle("hidden", loggedIn);
    $("logoutNavBtn").classList.toggle("hidden", !loggedIn);

    if (loggedIn) {
      $("userEmailLabel").textContent = authState.profile?.display_name || authState.user.email;
      $("userRoleBadge").textContent = authState.profile?.role || "member";
    }
  }

  function getImportedReportSummary(report) {
    const summary = report.totalsMatch === false
      ? `Annual building total (${formatNumber(report.buildingTotalKwh)} kWh) differs from monthly campus total (${formatNumber(report.monthlyTotalKwh)} kWh); review the source files.`
      : report.totalsMatch === null
        ? "Select both file types for a cross-check."
        : `Annual and monthly totals match (${formatNumber(report.monthlyTotalKwh)} kWh).`;
    const files = (report.fileNames || []).join(" and ");
    const ignored = report.ignoredSources?.length
      ? ` Ignored unrelated sheets/files: ${report.ignoredSources.join(", ")}.`
      : "";
    return `Loaded ${files || "saved report"}. ${summary} Report year is unspecified.${ignored}`;
  }

  function activateImportedReport(report, options) {
    const settings = options || {};
    appState.importedReport = report;
    appState.importedReportId = settings.record?.id || null;
    appState.importedReportOwnerId = settings.ownerId || null;
    appState.importSaveStatus = settings.record ? "saved" : "idle";

    $("buildingFilter").value = "All Buildings";
    $("buildingFilter").disabled = true;
    $("yearFilter").innerHTML = '<option value="imported">Year not provided by file</option>';
    $("yearFilter").disabled = true;
    $("clearImportedDataBtn").classList.remove("hidden");
    $("importStatus").textContent = getImportedReportSummary(report);
    if (settings.record) {
      const savedAt = new Date(settings.record.created_at).toLocaleString();
      $("importStatus").textContent += ` Saved privately to Supabase on ${savedAt}.`;
    }
    if (report.tariffPerKwh !== null) {
      $("priceInput").value = Number(report.tariffPerKwh).toFixed(2);
    }
    populateBuildingSelects();
    $("buildingFilter").value = "All Buildings";
    $("buildingFilter").disabled = true;
    renderDashboard();
    syncNavbarAndStatus();
  }

  function resetImportedReportMode() {
    appState.importedReport = null;
    appState.importedReportId = null;
    appState.importedReportOwnerId = null;
    appState.importSaveStatus = "idle";
    $("buildingFilter").disabled = false;
    $("yearFilter").innerHTML = '<option value="2026">2026</option><option value="2025">2025</option>';
    $("yearFilter").disabled = false;
    $("yearFilter").value = String(appState.selectedYear);
    $("clearImportedDataBtn").classList.add("hidden");
    $("importStatus").textContent = "Choose CSV, TSV, JSON, or Excel/ODS files. Signed-in imports save normalized report data privately to Supabase; original files stay in this browser.";
    renderDashboard();
    syncNavbarAndStatus();
  }

  function renderSavedReportHistory() {
    const history = $("savedReportHistory");
    const select = $("savedReportSelect");
    if (!window.CampusAuth.isAuthenticated() || !appState.savedReports.length) {
      history.classList.add("hidden");
      select.innerHTML = "";
      return;
    }

    select.innerHTML = appState.savedReports.map((record) => {
      const date = new Date(record.created_at).toLocaleString();
      const files = (record.source_files || []).join(", ");
      const label = `${date} — ${files || "Imported report"}`;
      return `<option value="${escapeHtml(record.id)}">${escapeHtml(label)}</option>`;
    }).join("");
    if (appState.importedReportId) select.value = appState.importedReportId;
    history.classList.remove("hidden");
  }

  async function refreshSavedReportHistory(userId, force) {
    if (!force && appState.savedReportsOwnerId === userId) return appState.savedReports;
    appState.savedReportsOwnerId = userId;
    try {
      const records = await window.CampusDB.fetchImportedReports(userId);
      if (window.CampusAuth.getState().user?.id !== userId) return [];
      appState.savedReports = records;
      renderSavedReportHistory();
      return records;
    } catch (err) {
      appState.savedReportsOwnerId = null;
      throw err;
    }
  }

  async function saveImportedReportToSupabase(userId) {
    if (!appState.importedReport || appState.importedReportId || appState.importSaveStatus === "saving" || appState.importSaveStatus === "error") {
      return;
    }
    if (!userId) {
      appState.importSaveStatus = "pending";
      $("importStatus").textContent = `${getImportedReportSummary(appState.importedReport)} Sign in to save this report to Supabase.`;
      return;
    }

    const report = appState.importedReport;
    appState.importedReportOwnerId = userId;
    appState.importSaveStatus = "saving";
    $("importStatus").textContent = `${getImportedReportSummary(report)} Saving privately to Supabase...`;

    let savedRecord;
    try {
      savedRecord = await window.CampusDB.saveImportedReport({ userId, report });
    } catch (err) {
      if (appState.importedReport !== report || window.CampusAuth.getState().user?.id !== userId) return;
      appState.importSaveStatus = "error";
      $("importStatus").textContent = `${getImportedReportSummary(report)} Save failed: ${err.message}. Apply the imported-reports migration and upload again.`;
      showToast(`Could not save report to Supabase: ${err.message}`, true);
      return;
    }

    if (appState.importedReport !== report || window.CampusAuth.getState().user?.id !== userId) return;
    appState.importedReportId = savedRecord.id;
    appState.importSaveStatus = "saved";
    $("importStatus").textContent = `${getImportedReportSummary(report)} Saved privately to Supabase.`;
    syncNavbarAndStatus();
    showToast("Report saved to your private Supabase history.");
    try {
      await refreshSavedReportHistory(userId, true);
      renderSavedReportHistory();
    } catch (err) {
      showToast(`Report was saved, but history could not be refreshed: ${err.message}`, true);
    }
  }

  async function syncImportedReportsWithAuth() {
    const userId = window.CampusAuth.getState().user?.id || null;
    if (appState.importedReportOwnerId && appState.importedReportOwnerId !== userId) {
      resetImportedReportMode();
    }

    if (!userId) {
      appState.savedReports = [];
      appState.savedReportsOwnerId = null;
      renderSavedReportHistory();
      return;
    }

    if (appState.importedReport && !appState.importedReportId) {
      await saveImportedReportToSupabase(userId);
      return;
    }

    if (appState.savedReportsOwnerId !== userId) {
      try {
        const reports = await refreshSavedReportHistory(userId, false);
        if (!appState.importedReport && reports.length) {
          activateImportedReport(reports[0].report_data, {
            record: reports[0],
            ownerId: userId
          });
        }
      } catch (err) {
        showToast(`Could not load private report history: ${err.message}`, true);
      }
    }
  }

  async function refreshAllData() {
    try {
      const data = await window.CampusDB.fetchDashboardData(appState.selectedYear);
      appState.source = data.source;
      appState.buildings = data.buildings;
      appState.rawReadings = data.readings;
      appState.mergedReadings = mergeReadings(data.readings);
      appState.tips = data.tips;
      appState.settings = data.settings;

      if (!appState.importedReport) {
        $("priceInput").value = data.settings.tariff_per_kwh ?? 8;
      }

      populateBuildingSelects();
      populateMonthSelect();
      renderDashboard();
      if (appState.route === "manage") renderManageView();
      if (appState.route === "settings") renderSettingsView();
    } catch (err) {
      console.error("Data load error:", err);
      showToast(err.message || "Failed to load data from Supabase.", true);
    }
  }

  // ==========================================================================
  // CSV Export & Event Listeners
  // ==========================================================================
  function downloadCSV() {
    const escapeCsv = (value) => {
      const text = String(value ?? "");
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    if (appState.importedReport) {
      const report = appState.importedReport;
      const tariff = Number($("priceInput").value || 0);
      const rows = [
        ["Building annual totals"],
        ["Building", "Category", "Annual Consumption (kWh)", "Share (%)", "Monthly Average (kWh)", "Estimated Monthly Cost (Rs)"],
        ...(report.buildings || []).map((building) => [
          building.name,
          building.category,
          building.annualKwh,
          building.sharePercent,
          building.monthlyAverageKwh,
          building.monthlyAverageKwh * tariff
        ]),
        [],
        ["Campus monthly totals"],
        ["Month", "Consumption (kWh)", "Change vs Previous Month", "Trend", "Estimated Cost (Rs)"],
        ...(report.monthly || []).map((row, index) => {
          const previous = index ? report.monthly[index - 1].consumptionKwh : null;
          const change = previous ? ((row.consumptionKwh - previous) / previous) * 100 : null;
          return [
            row.month,
            row.consumptionKwh,
            change === null ? "" : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`,
            change === null ? "" : change > 0 ? "Increase" : change < 0 ? "Decrease" : "No change",
            row.consumptionKwh * tariff
          ];
        })
      ];
      const csv = "\uFEFF" + rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "university-energy-report.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }

    const matrix = buildMonthlyMatrix();
    const headers = ["Month", ...appState.buildings.map((b) => b.name), "Total Consumption (kWh)"];
    const csvRows = [
      headers.map(escapeCsv).join(","),
      ...matrix.map((row) =>
        [row.month, ...appState.buildings.map((b) => row.byBuilding[b.id] || 0), row.total]
          .map(escapeCsv)
          .join(",")
      )
    ];

    const csv = "\uFEFF" + csvRows.join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `campus-electricity-${appState.selectedYear}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openConnectModal() {
    const cfg = window.CampusDB.getSavedConfig();
    $("sbUrlInput").value = cfg.url;
    $("sbKeyInput").value = cfg.key;
    $("connectModal").classList.remove("hidden");
  }

  function closeConnectModal() {
    $("connectModal").classList.add("hidden");
  }

  function bindEvents() {
    window.addEventListener("hashchange", () => {
      const hash = window.location.hash;
      if (hash && !hash.startsWith("#/")) {
        // Section anchor (#trends, #buildings, etc.) -> show overview first
        if (appState.route !== "overview") {
          applyRoute("overview");
        }
        return;
      }
      applyRoute();
    });

    document.querySelectorAll("[data-scroll]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        if (!window.CampusAuth.isAuthenticated()) {
          applyRoute("overview");
          return;
        }
        const targetId = el.dataset.scroll;
        if (appState.route !== "overview") {
          window.location.hash = "#/overview";
          setTimeout(() => document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth" }), 60);
        } else {
          document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth" });
        }
      });
    });

    $("buildingFilter").addEventListener("change", renderDashboard);
    $("priceInput").addEventListener("input", renderDashboard);
    $("importCsvBtn").addEventListener("click", () => $("importCsvInput").click());
    $("importCsvInput").addEventListener("change", async (event) => {
      const files = Array.from(event.target.files || []);
      event.target.value = "";
      if (!files.length) return;

      try {
        const sources = await window.CampusEnergyImport.prepareFiles(files);
        const parsed = window.CampusEnergyImport.parseFiles(sources);
        const userId = window.CampusAuth.getState().user?.id || null;
        activateImportedReport(parsed, { ownerId: userId });
        if (userId) {
          await saveImportedReportToSupabase(userId);
        } else {
          await saveImportedReportToSupabase(null);
          showToast("Sign in to save this report to Supabase.");
        }
      } catch (err) {
        console.error("File import error:", err);
        showToast(err.message || "Could not analyze the selected files.", true);
      }
    });
    $("clearImportedDataBtn").addEventListener("click", async () => {
      resetImportedReportMode();
      await refreshAllData();
    });
    $("loadSavedReportBtn").addEventListener("click", () => {
      const record = appState.savedReports.find((item) => item.id === $("savedReportSelect").value);
      if (!record) {
        showToast("Select a saved report first.", true);
        return;
      }
      const userId = window.CampusAuth.getState().user?.id;
      activateImportedReport(record.report_data, { record, ownerId: userId });
      showToast("Saved report loaded.");
    });
    $("yearFilter").addEventListener("change", async (e) => {
      appState.selectedYear = Number(e.target.value) || 2026;
      $("manageYearInput").value = appState.selectedYear;
      await refreshAllData();
    });
    $("downloadBtn").addEventListener("click", downloadCSV);

    // Connect modal
    $("footerConnectBtn").addEventListener("click", openConnectModal);
    $("openConnectModalBtn").addEventListener("click", openConnectModal);
    $("closeConnectModalBtn").addEventListener("click", closeConnectModal);
    $("connectModal").addEventListener("click", (e) => {
      if (e.target === $("connectModal")) closeConnectModal();
    });

    $("connectForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      window.CampusDB.saveConfig($("sbUrlInput").value, $("sbKeyInput").value);
      closeConnectModal();
      await window.CampusAuth.syncSession();
      window.CampusDB.subscribeToChanges(refreshAllData);
      syncNavbarAndStatus();
      await refreshAllData();
      showToast("Connected to Supabase!");
    });

    $("clearConfigBtn").addEventListener("click", async () => {
      window.CampusDB.clearConfig();
      closeConnectModal();
      await window.CampusAuth.syncSession();
      syncNavbarAndStatus();
      await refreshAllData();
      showToast("Switched back to Preview Mode.");
    });

    // Auth form (authorized sign-in only)
    $("authForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("authErrorBox").classList.add("hidden");
      $("authSuccessBox").classList.add("hidden");

      const email = $("authEmail").value.trim();
      const password = $("authPassword").value;
      const submitBtn = $("authSubmitBtn");

      submitBtn.disabled = true;
      submitBtn.textContent = "Signing in...";

      try {
        await window.CampusAuth.signIn(email, password);
        showToast("Signed in successfully!");
        if (appState.route === "login") {
          navigateTo(window.CampusAuth.consumeIntendedRoute());
        }
      } catch (err) {
        const msg = err?.message || "Authentication failed.";
        if (msg === "Invalid login credentials") {
          $("authErrorBox").textContent =
            "Invalid email or password. Confirm this account exists under Supabase Authentication → Users and that its email is verified.";
        } else if (msg.toLowerCase().includes("email not confirmed")) {
          $("authErrorBox").textContent =
            "Please verify this account's email address before signing in.";
        } else if (msg.includes("only request this after")) {
          $("authErrorBox").textContent = `${msg} (Please wait before retrying.)`;
        } else {
          $("authErrorBox").textContent = msg;
        }
        $("authErrorBox").classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Sign In";
      }
    });

    $("magicLinkBtn").addEventListener("click", async () => {
      $("authErrorBox").classList.add("hidden");
      $("authSuccessBox").classList.add("hidden");
      const email = $("authEmail").value.trim();
      if (!email) {
        $("authErrorBox").textContent = "Enter your email address first.";
        $("authErrorBox").classList.remove("hidden");
        return;
      }
      const magicBtn = $("magicLinkBtn");
      magicBtn.disabled = true;
      try {
        await window.CampusAuth.sendMagicLink(email);
        $("authSuccessBox").textContent = "Magic link sent! Check your inbox.";
        $("authSuccessBox").classList.remove("hidden");
      } catch (err) {
        $("authErrorBox").textContent = err.message || "Could not send magic link.";
        $("authErrorBox").classList.remove("hidden");
      } finally {
        magicBtn.disabled = false;
      }
    });

    $("logoutNavBtn").addEventListener("click", async () => {
      await window.CampusAuth.signOut();
      showToast("Signed out.");
      navigateTo("login");
    });

    // Protected Manage Data forms
    let editingPublicRowId = null;

    $("readingForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const authState = window.CampusAuth.getState();
      if (!authState.user) return;

      try {
        await window.CampusDB.upsertReading({
          buildingId: Number($("manageBuildingSelect").value),
          year: Number($("manageYearInput").value),
          monthNum: Number($("manageMonthSelect").value),
          kwh: Number($("manageKwhInput").value),
          notes: $("manageNotesInput").value,
          userId: authState.user.id,
          isAdmin: window.CampusAuth.isAdmin(),
          editingPublicRowId
        });
        editingPublicRowId = null;
        $("manageKwhInput").value = "";
        $("manageNotesInput").value = "";
        showToast("Reading saved to Supabase!");
        await refreshAllData();
      } catch (err) {
        showToast(err.message || "Failed to save reading.", true);
      }
    });

    $("buildingForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const authState = window.CampusAuth.getState();
      if (!authState.user) return;

      try {
        await window.CampusDB.createBuilding({
          name: $("newBuildingName").value,
          category: $("newBuildingCategory").value,
          floorAreaSqm: $("newBuildingArea").value,
          userId: authState.user.id
        });
        $("newBuildingName").value = "";
        $("newBuildingArea").value = "";
        showToast("Building added!");
        await refreshAllData();
      } catch (err) {
        showToast(err.message || "Failed to create building.", true);
      }
    });

    $("manageReadingsTable").addEventListener("click", async (e) => {
      const editBtn = e.target.closest("[data-edit-reading]");
      if (editBtn) {
        $("manageBuildingSelect").value = editBtn.dataset.building;
        $("manageYearInput").value = editBtn.dataset.year;
        $("manageMonthSelect").value = editBtn.dataset.month;
        $("manageKwhInput").value = editBtn.dataset.kwh;
        $("manageNotesInput").value = editBtn.dataset.notes;
        editingPublicRowId =
          window.CampusAuth.isAdmin() && editBtn.dataset.public === "true"
            ? Number(editBtn.dataset.editReading)
            : null;
        $("manageKwhInput").focus();
        return;
      }

      const delBtn = e.target.closest("[data-delete-reading]");
      if (delBtn) {
        try {
          await window.CampusDB.deleteReading(Number(delBtn.dataset.deleteReading));
          showToast("Reading deleted.");
          await refreshAllData();
        } catch (err) {
          showToast(err.message || "Could not delete reading.", true);
        }
      }
    });

    $("customBuildingsList").addEventListener("click", async (e) => {
      const delBtn = e.target.closest("[data-delete-building]");
      if (!delBtn) return;
      try {
        await window.CampusDB.deleteBuilding(Number(delBtn.dataset.deleteBuilding));
        showToast("Building removed.");
        await refreshAllData();
      } catch (err) {
        showToast(err.message || "Could not delete building.", true);
      }
    });

    // Protected Settings forms
    $("settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const authState = window.CampusAuth.getState();
      if (!authState.user) return;

      try {
        await window.CampusDB.saveSettings({
          userId: authState.user.id,
          campusName: $("settingsCampusName").value,
          tariffPerKwh: $("settingsTariff").value,
          co2Factor: $("settingsCo2").value
        });
        showToast("Preferences saved!");
        await refreshAllData();
      } catch (err) {
        showToast(err.message || "Could not save preferences.", true);
      }
    });

    $("profileForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const authState = window.CampusAuth.getState();
      if (!authState.user) return;

      try {
        const updated = await window.CampusDB.updateProfile(authState.user.id, $("profileName").value);
        if (updated) {
          $("userEmailLabel").textContent = updated.display_name || authState.user.email;
        }
        showToast("Profile updated!");
      } catch (err) {
        showToast(err.message || "Could not update profile.", true);
      }
    });
  }

  async function init() {
    bindEvents();

    await window.CampusAuth.syncSession();

    window.CampusAuth.onChange(async () => {
      syncNavbarAndStatus();
      await syncImportedReportsWithAuth();
      if (window.CampusAuth.isAuthenticated()) {
        window.CampusDB.subscribeToChanges(refreshAllData);
        await refreshAllData();
      } else {
        window.CampusDB.unsubscribeFromChanges();
        await refreshAllData();
      }
      applyRoute(appState.route);
    });

    syncNavbarAndStatus();
    if (window.CampusAuth.isAuthenticated()) {
      window.CampusDB.subscribeToChanges(refreshAllData);
    }
    await refreshAllData();
    await syncImportedReportsWithAuth();
    applyRoute();
  }

  document.addEventListener("DOMContentLoaded", init);
})();

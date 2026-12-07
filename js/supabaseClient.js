// ============================================================================
// CampusEnergy - Supabase Data Layer & Preview Fallback
// ============================================================================
(function () {
  const STORAGE_KEY = "campus_energy_supabase_config_v1";

  const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  const FALLBACK_BUILDINGS = [
    { id: 1, slug: "library",   name: "Library",        category: "Academic Support", floor_area_sqm: 4200,  owner_id: null, is_public: true },
    { id: 2, slug: "hostel",    name: "Hostel",         category: "Residential",      floor_area_sqm: 12500, owner_id: null, is_public: true },
    { id: 3, slug: "academic",  name: "Academic Block", category: "Academic",         floor_area_sqm: 9800,  owner_id: null, is_public: true },
    { id: 4, slug: "cafeteria", name: "Cafeteria",      category: "Dining & Commons", floor_area_sqm: 2100,  owner_id: null, is_public: true },
    { id: 5, slug: "labs",      name: "Labs",           category: "Research & Labs",  floor_area_sqm: 5400,  owner_id: null, is_public: true }
  ];

  const FALLBACK_MATRIX = [
    { month: "January",   library: 8000,  hostel: 27000, academic: 23000, cafeteria: 6000, labs: 16000 },
    { month: "February",  library: 8500,  hostel: 30000, academic: 25000, cafeteria: 6500, labs: 18000 },
    { month: "March",     library: 9000,  hostel: 34000, academic: 29000, cafeteria: 7000, labs: 23000 },
    { month: "April",     library: 9500,  hostel: 40000, academic: 34000, cafeteria: 7500, labs: 27000 },
    { month: "May",       library: 11000, hostel: 48000, academic: 41000, cafeteria: 9000, labs: 33000 },
    { month: "June",      library: 10000, hostel: 44000, academic: 38000, cafeteria: 8500, labs: 29500 },
    { month: "July",      library: 9500,  hostel: 39000, academic: 33000, cafeteria: 7500, labs: 27500 },
    { month: "August",    library: 9000,  hostel: 36000, academic: 31000, cafeteria: 7000, labs: 21500 },
    { month: "September", library: 8500,  hostel: 33000, academic: 29000, cafeteria: 6500, labs: 19000 },
    { month: "October",   library: 8500,  hostel: 30000, academic: 27000, cafeteria: 6500, labs: 20000 },
    { month: "November",  library: 9000,  hostel: 27000, academic: 24000, cafeteria: 7000, labs: 21000 },
    { month: "December",  library: 8500,  hostel: 26000, academic: 25000, cafeteria: 6500, labs: 15000 }
  ];

  const FALLBACK_TIPS = [
    { id: 1, icon: "⚡", title: "Switch off idle lights and fans", description: "Turn off electrical appliances when leaving a room." },
    { id: 2, icon: "♧",  title: "Use LED lighting",                description: "Replace conventional bulbs with energy-efficient LEDs." },
    { id: 3, icon: "❄",  title: "Set AC to 24–25°C",               description: "Choose a comfortable and energy-conscious temperature." },
    { id: 4, icon: "↯",  title: "Unplug idle chargers",            description: "Disconnect chargers and devices when not in use." },
    { id: 5, icon: "☀",  title: "Use natural daylight",            description: "Make use of sunlight instead of unnecessary lighting." },
    { id: 6, icon: "◷",  title: "Schedule lab shutdown",           description: "Switch off laboratory equipment after working hours." }
  ];

  let client = null;
  let realtimeChannel = null;

  function buildFallbackReadings(year) {
    const rows = [];
    let id = 1;
    FALLBACK_MATRIX.forEach((row, idx) => {
      const monthNum = idx + 1;
      FALLBACK_BUILDINGS.forEach((b) => {
        rows.push({
          id: id++,
          building_id: b.id,
          reading_year: year,
          month_num: monthNum,
          month_name: row.month,
          kwh: row[b.slug],
          notes: "Sample campus baseline",
          recorded_by: null,
          is_public: true
        });
      });
    });
    return rows;
  }

  function getSavedConfig() {
    let stored = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch (_) {
      stored = {};
    }

    const fileCfg = window.CAMPUS_ENERGY_CONFIG || {};
    const url = (stored.SUPABASE_URL || fileCfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const key = (stored.SUPABASE_PUBLISHABLE_KEY || fileCfg.SUPABASE_PUBLISHABLE_KEY || "").trim();

    return { url, key };
  }

  function saveConfig(url, key) {
    const cleanUrl = (url || "").trim().replace(/\/+$/, "");
    const cleanKey = (key || "").trim();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ SUPABASE_URL: cleanUrl, SUPABASE_PUBLISHABLE_KEY: cleanKey })
    );
    initClient();
  }

  function clearConfig() {
    localStorage.removeItem(STORAGE_KEY);
    initClient();
  }

  function initClient() {
    const { url, key } = getSavedConfig();
    if (url && key && window.supabase && typeof window.supabase.createClient === "function") {
      client = window.supabase.createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    } else {
      client = null;
    }
    return client;
  }

  function isConfigured() {
    return Boolean(client);
  }

  function getClient() {
    return client;
  }

  async function fetchDashboardData(year) {
    const targetYear = Number(year) || 2026;

    if (!client) {
      return {
        source: "preview",
        buildings: FALLBACK_BUILDINGS.slice(),
        readings: buildFallbackReadings(targetYear),
        tips: FALLBACK_TIPS.slice(),
        settings: {
          campus_name: "CampusEnergy",
          tariff_per_kwh: 8,
          co2_factor_kg_per_kwh: 0.82
        }
      };
    }

    const [buildingsRes, readingsRes, settingsRes, tipsRes] = await Promise.all([
      client
        .from("buildings")
        .select("id, slug, name, category, floor_area_sqm, owner_id, is_public")
        .order("id", { ascending: true }),
      client
        .from("energy_readings")
        .select("id, building_id, reading_year, month_num, month_name, kwh, notes, recorded_by, is_public")
        .eq("reading_year", targetYear)
        .order("month_num", { ascending: true }),
      client
        .from("campus_settings")
        .select("id, owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code")
        .order("owner_id", { ascending: false, nullsFirst: false }),
      client
        .from("energy_tips")
        .select("id, icon, title, description, sort_order")
        .order("sort_order", { ascending: true })
    ]);

    if (buildingsRes.error) throw buildingsRes.error;
    if (readingsRes.error) throw readingsRes.error;

    const settingsList = settingsRes.data || [];
    const activeSettings =
      settingsList.find((s) => s.owner_id !== null) ||
      settingsList[0] || {
        campus_name: "CampusEnergy",
        tariff_per_kwh: 8,
        co2_factor_kg_per_kwh: 0.82
      };

    return {
      source: "supabase",
      buildings: buildingsRes.data || [],
      readings: readingsRes.data || [],
      tips: (tipsRes.data && tipsRes.data.length) ? tipsRes.data : FALLBACK_TIPS.slice(),
      settings: activeSettings
    };
  }

  async function upsertReading({ buildingId, year, monthNum, kwh, notes, userId, isAdmin, editingPublicRowId }) {
    if (!client) throw new Error("Connect Supabase first to save readings.");
    const monthName = MONTHS[monthNum - 1];
    if (!monthName) throw new Error("Invalid month selected.");
    if (!Number.isInteger(buildingId) || buildingId <= 0) throw new Error("Invalid building selected.");
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Invalid year selected.");
    if (!Number.isFinite(kwh) || kwh < 0) throw new Error("Consumption must be a non-negative number.");

    // Admin updating a shared campus baseline row directly
    if (isAdmin && editingPublicRowId) {
      const { data, error } = await client
        .from("energy_readings")
        .update({ kwh, notes: notes || null, month_name: monthName })
        .eq("id", editingPublicRowId)
        .select()
        .single();
      if (error) throw error;
      return data;
    }

    // Atomic upsert (single round-trip via energy_readings_scope_unique)
    const upsertPayload = {
      building_id: buildingId,
      reading_year: year,
      month_num: monthNum,
      month_name: monthName,
      kwh,
      notes: notes || null,
      recorded_by: userId,
      is_public: false
    };

    const { data, error } = await client
      .from("energy_readings")
      .upsert(upsertPayload, { onConflict: "building_id,reading_year,month_num,recorded_by" })
      .select("id, building_id, reading_year, month_num, month_name, kwh, notes, recorded_by, is_public")
      .single();

    if (!error) return data;
    if (error.code !== "42P10") throw error;

    // Fallback if 202612050002_optimize_indexes_and_upserts.sql has not been applied yet
    const { data: existing, error: findErr } = await client
      .from("energy_readings")
      .select("id")
      .eq("building_id", buildingId)
      .eq("reading_year", year)
      .eq("month_num", monthNum)
      .eq("recorded_by", userId)
      .maybeSingle();

    if (findErr) throw findErr;

    if (existing && existing.id) {
      const { data: updated, error: updErr } = await client
        .from("energy_readings")
        .update({ kwh, notes: notes || null, month_name: monthName })
        .eq("id", existing.id)
        .select("id, building_id, reading_year, month_num, month_name, kwh, notes, recorded_by, is_public")
        .single();
      if (updErr) throw updErr;
      return updated;
    }

    const { data: inserted, error: insErr } = await client
      .from("energy_readings")
      .insert(upsertPayload)
      .select("id, building_id, reading_year, month_num, month_name, kwh, notes, recorded_by, is_public")
      .single();

    if (insErr) throw insErr;
    return inserted;
  }

  async function deleteReading(id) {
    if (!client) throw new Error("Connect Supabase first.");
    const { error } = await client.from("energy_readings").delete().eq("id", id);
    if (error) throw error;
  }

  async function createBuilding({ name, category, floorAreaSqm, userId }) {
    if (!client) throw new Error("Connect Supabase first.");
    if (!name || !name.trim()) throw new Error("Building name is required.");
    const floorArea = floorAreaSqm ? Number(floorAreaSqm) : null;
    if (floorArea !== null && (!Number.isFinite(floorArea) || floorArea <= 0)) {
      throw new Error("Floor area must be greater than zero.");
    }
    const slugBase = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "building";
    const slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;

    const { data, error } = await client
      .from("buildings")
      .insert({
        slug,
        name: name.trim(),
        category: (category || "Campus Facility").trim(),
        floor_area_sqm: floorArea,
        owner_id: userId,
        is_public: false
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async function deleteBuilding(id) {
    if (!client) throw new Error("Connect Supabase first.");
    const { error } = await client.from("buildings").delete().eq("id", id);
    if (error) throw error;
  }

  async function saveSettings({ userId, campusName, tariffPerKwh, co2Factor }) {
    if (!client) throw new Error("Connect Supabase first.");
    const tariff = Number(tariffPerKwh);
    const co2 = Number(co2Factor);
    if (!Number.isFinite(tariff) || tariff < 0) throw new Error("Tariff must be a non-negative number.");
    if (!Number.isFinite(co2) || co2 < 0) throw new Error("CO2 factor must be a non-negative number.");

    const payload = {
      owner_id: userId,
      campus_name: campusName.trim() || "CampusEnergy",
      tariff_per_kwh: tariff,
      co2_factor_kg_per_kwh: co2
    };

    const { data, error } = await client
      .from("campus_settings")
      .upsert(payload, { onConflict: "owner_id" })
      .select("id, owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code")
      .single();

    if (!error) return data;
    if (error.code !== "42P10") throw error;

    // Fallback if 202612050002_optimize_indexes_and_upserts.sql has not been applied yet
    const { data: existing, error: findErr } = await client
      .from("campus_settings")
      .select("id")
      .eq("owner_id", userId)
      .maybeSingle();

    if (findErr) throw findErr;

    if (existing && existing.id) {
      const { data: updated, error: updErr } = await client
        .from("campus_settings")
        .update({
          campus_name: payload.campus_name,
          tariff_per_kwh: payload.tariff_per_kwh,
          co2_factor_kg_per_kwh: payload.co2_factor_kg_per_kwh
        })
        .eq("id", existing.id)
        .select("id, owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code")
        .single();
      if (updErr) throw updErr;
      return updated;
    }

    const { data: inserted, error: insErr } = await client
      .from("campus_settings")
      .insert(payload)
      .select("id, owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code")
      .single();
    if (insErr) throw insErr;
    return inserted;
  }

  async function fetchProfile(userId) {
    if (!client || !userId) return null;
    const { data, error } = await client
      .from("profiles")
      .select("id, email, display_name, role")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      console.warn("Could not load the signed-in user's profile:", error.message);
      return null;
    }
    return data;
  }

  async function saveImportedReport({ userId, report }) {
    if (!client) throw new Error("Connect Supabase first to save imported reports.");
    if (!userId) throw new Error("Sign in to save imported reports.");
    const { data, error } = await client
      .from("energy_data_imports")
      .insert({
        owner_id: userId,
        source_files: report.fileNames || [],
        reading_year: report.readingYear || null,
        report_data: report
      })
      .select("id, owner_id, source_files, reading_year, report_data, created_at")
      .single();
    if (error) throw error;
    return data;
  }

  async function fetchImportedReports(userId) {
    if (!client) throw new Error("Connect Supabase to load imported report history.");
    if (!userId) throw new Error("Sign in to view imported report history.");
    const { data, error } = await client
      .from("energy_data_imports")
      .select("id, owner_id, source_files, reading_year, report_data, created_at")
      .eq("owner_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return data || [];
  }

  async function updateProfile(userId, displayName) {
    if (!client) throw new Error("Connect Supabase first.");
    const { data, error } = await client
      .from("profiles")
      .update({ display_name: displayName.trim() })
      .eq("id", userId)
      .select("id, email, display_name, role")
      .single();
    if (error) throw error;
    return data;
  }

  function subscribeToChanges(onChange) {
    if (!client) return;
    unsubscribeFromChanges();

    realtimeChannel = client
      .channel("campus-energy-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "energy_readings" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "buildings" }, onChange)
      .subscribe();
  }

  function unsubscribeFromChanges() {
    if (client && realtimeChannel) {
      client.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
  }

  initClient();

  window.CampusDB = {
    MONTHS,
    getSavedConfig,
    saveConfig,
    clearConfig,
    isConfigured,
    getClient,
    fetchDashboardData,
    upsertReading,
    deleteReading,
    createBuilding,
    deleteBuilding,
    saveSettings,
    fetchProfile,
    saveImportedReport,
    fetchImportedReports,
    updateProfile,
    subscribeToChanges,
    unsubscribeFromChanges
  };
})();

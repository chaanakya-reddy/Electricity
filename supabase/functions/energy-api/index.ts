// Supabase Edge Function: energy-api
// Provides server-side analytics, CSV export, and authenticated CRUD endpoints
// backed by Supabase Postgres & Row Level Security.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getClients(req: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const authHeader = req.headers.get("Authorization") ?? "";

  // User-scoped client: passes caller's JWT so Postgres RLS applies automatically.
  const supabase = createClient(supabaseUrl, anonKey, {
    global: {
      headers: authHeader ? { Authorization: authHeader } : {},
    },
  });

  return { supabase, authHeader };
}

async function requireAuthenticatedUser(supabase: ReturnType<typeof createClient>, authHeader: string) {
  if (!authHeader.startsWith("Bearer ")) {
    return { user: null, error: "Missing Bearer token" };
  }
  const token = authHeader.slice(7).trim();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return { user: null, error: error?.message ?? "Invalid or expired session" };
  }
  return { user: data.user, error: null };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  // Strip `/functions/v1/energy-api` or `/energy-api` prefix
  const route = url.pathname.replace(/^.*\/energy-api/, "") || "/";
  const { supabase, authHeader } = getClients(req);

  try {
    // 1. Health check
    if (req.method === "GET" && (route === "/" || route === "/health")) {
      const { error } = await supabase.from("buildings").select("id", { count: "exact", head: true });
      if (error) {
        return jsonResponse({ ok: false, error: error.message }, 500);
      }
      return jsonResponse({ ok: true, service: "campus-energy-api", timestamp: new Date().toISOString() });
    }

    // 2. Server-side summary & analytics
    if (req.method === "GET" && route === "/summary") {
      const year = Number(url.searchParams.get("year") ?? "2026");
      const buildingFilter = url.searchParams.get("building") ?? "All Buildings";

      const [{ data: buildings, error: bErr }, { data: readings, error: rErr }, { data: settingsRows }] =
        await Promise.all([
          supabase.from("buildings").select("id, slug, name, category, floor_area_sqm, owner_id, is_public").order("id"),
          supabase
            .from("energy_readings")
            .select("id, building_id, reading_year, month_num, month_name, kwh, recorded_by, is_public")
            .eq("reading_year", year)
            .order("month_num"),
          supabase
            .from("campus_settings")
            .select("id, owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code")
            .order("owner_id", { ascending: false, nullsFirst: false })
            .limit(2),
        ]);

      if (bErr) return jsonResponse({ error: bErr.message }, 400);
      if (rErr) return jsonResponse({ error: rErr.message }, 400);

      // Prefer user-specific settings over global default
      const settings =
        (settingsRows ?? []).find((s: { owner_id: string | null }) => s.owner_id !== null) ??
        (settingsRows ?? [])[0] ?? {
          tariff_per_kwh: 8,
          co2_factor_kg_per_kwh: 0.82,
          campus_name: "CampusEnergy",
        };

      // Merge public baseline with user-owned overrides (user row wins per building+month)
      const readingMap = new Map<string, typeof readings[number]>();
      for (const r of readings ?? []) {
        const key = `${r.building_id}:${r.month_num}`;
        const existing = readingMap.get(key);
        if (!existing || r.recorded_by !== null) {
          readingMap.set(key, r);
        }
      }

      const mergedReadings = Array.from(readingMap.values());
      const buildingTotals = (buildings ?? []).map((b) => {
        const total = mergedReadings
          .filter((r) => r.building_id === b.id)
          .reduce((sum, r) => sum + Number(r.kwh), 0);
        return { ...b, total };
      }).sort((a, b) => b.total - a.total);

      const grandTotal = buildingTotals.reduce((sum, b) => sum + b.total, 0);
      const monthly = MONTHS.map((monthName, idx) => {
        const monthNum = idx + 1;
        const rows = mergedReadings.filter((r) => r.month_num === monthNum);
        const totalAll = rows.reduce((sum, r) => sum + Number(r.kwh), 0);
        const selectedBuilding = (buildings ?? []).find((b) => b.name === buildingFilter || b.slug === buildingFilter);
        const consumption =
          buildingFilter === "All Buildings" || !selectedBuilding
            ? totalAll
            : Number(rows.find((r) => r.building_id === selectedBuilding.id)?.kwh ?? 0);
        return { month_num: monthNum, month_name: monthName, consumption, campus_total: totalAll };
      });

      return jsonResponse({
        year,
        settings,
        buildings: buildingTotals,
        monthly,
        grandTotal,
        co2Kg: Math.round(grandTotal * Number(settings.co2_factor_kg_per_kwh ?? 0.82)),
      });
    }

    // 3. Protected endpoint: upsert a reading (requires authenticated JWT)
    if (req.method === "POST" && route === "/readings") {
      const { user, error: authError } = await requireAuthenticatedUser(supabase, authHeader);
      if (!user) return jsonResponse({ error: authError }, 401);

      const payload = await req.json();
      const buildingId = Number(payload.building_id);
      const readingYear = Number(payload.reading_year ?? 2026);
      const monthNum = Number(payload.month_num);
      const kwh = Number(payload.kwh);
      const notes = typeof payload.notes === "string" ? payload.notes.slice(0, 500) : null;

      if (!Number.isInteger(buildingId) || buildingId <= 0) {
        return jsonResponse({ error: "Invalid building_id" }, 400);
      }
      if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
        return jsonResponse({ error: "month_num must be between 1 and 12" }, 400);
      }
      if (!Number.isInteger(readingYear) || readingYear < 2000 || readingYear > 2100) {
        return jsonResponse({ error: "reading_year must be between 2000 and 2100" }, 400);
      }
      if (!Number.isFinite(kwh) || kwh < 0) {
        return jsonResponse({ error: "kwh must be a non-negative number" }, 400);
      }

      const monthName = MONTHS[monthNum - 1];

      const upsertPayload = {
        building_id: buildingId,
        reading_year: readingYear,
        month_num: monthNum,
        month_name: monthName,
        kwh,
        notes,
        recorded_by: user.id,
        is_public: false,
      };

      const result = await supabase
        .from("energy_readings")
        .upsert(upsertPayload, { onConflict: "building_id,reading_year,month_num,recorded_by" })
        .select("id, building_id, reading_year, month_num, month_name, kwh, notes, recorded_by, is_public")
        .single();

      if (result.error) {
        return jsonResponse({ error: result.error.message }, 400);
      }
      return jsonResponse({ reading: result.data }, 200);
    }

    // 4. Protected endpoint: delete a user-owned reading
    if (req.method === "DELETE" && route.startsWith("/readings/")) {
      const { user, error: authError } = await requireAuthenticatedUser(supabase, authHeader);
      if (!user) return jsonResponse({ error: authError }, 401);

      const id = Number(route.split("/").pop());
      if (!Number.isInteger(id) || id <= 0) {
        return jsonResponse({ error: "Invalid reading id" }, 400);
      }

      const { error } = await supabase.from("energy_readings").delete().eq("id", id);
      if (error) return jsonResponse({ error: error.message }, 400);

      return jsonResponse({ deleted: true, id });
    }

    return jsonResponse({ error: "Not found" }, 404);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});

// Keeps the Google permission for My Day on the server and hands the page short-lived access.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

import ICAL from "npm:ical.js@1.5.0";
import { houseEvents } from "./house.ts";
import { headlines } from "./news.ts";

const OWNER = "b0198155-5a73-4c49-9d24-f977c062a3bd"; // only this account may use it
const cors = {
  "Access-Control-Allow-Origin": "https://farnanjeff-mark.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data } = await admin.auth.getUser(jwt);
  if (data.user?.id !== OWNER) return reply({ error: "This app is private." }, 403);

  const body = await req.json().catch(() => ({}));
  const table = admin.from("myday_google_tokens");
  if (body.action === "save" && typeof body.refresh_token === "string") {
    const { error } = await table.upsert({ user_id: OWNER, refresh_token: body.refresh_token });
    return error ? reply({ error: "Couldn't save the Google permission." }, 500) : reply({ ok: true });
  }
  if (body.action === "token") {
    const id = Deno.env.get("MYDAY_GOOGLE_CLIENT_ID"), secret = Deno.env.get("MYDAY_GOOGLE_CLIENT_SECRET");
    if (!id || !secret) return reply({ error: "The Google keys aren't set in Supabase yet." }, 500);
    const { data: row } = await table.select("refresh_token").eq("user_id", OWNER).maybeSingle();
    if (!row) return reply({ error: "reconnect" }, 401);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: row.refresh_token, grant_type: "refresh_token" }),
    });
    const out = await res.json();
    if (out.error === "invalid_grant") return reply({ error: "reconnect" }, 401);
    if (!res.ok) return reply({ error: "Google refused: " + out.error }, 502);
    return reply({ access_token: out.access_token, expires_in: out.expires_in });
  }
  if (body.action === "house") {
    // The feed address is a private link, kept only as a secret on the server.
    const link = (Deno.env.get("MYDAY_HOUSE_ICS_URL") ?? "").trim().replace(/^webcals?:/i, "https:");
    if (!link) return reply({ configured: false });
    const from = new Date(body.from), to = new Date(body.to);
    if (isNaN(+from) || isNaN(+to)) return reply({ error: "Unknown request." }, 400);
    try {
      const res = await fetch(link, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) return reply({ error: "The House calendar link answered " + res.status + "." }, 502);
      return reply({ configured: true, events: houseEvents(ICAL, await res.text(), from, to) });
    } catch (_e) {
      return reply({ error: "Couldn't read the House calendar link." }, 502);
    }
  }
  if (body.action === "news") return reply(await headlines());
  return reply({ error: "Unknown request." }, 400);
});

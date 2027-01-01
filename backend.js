/* Connects the My Day page to Supabase, Google Calendar, Gmail and the National Weather Service.
   The key below is Supabase's publishable key, which is meant to be public. No secrets belong here. */
(() => {
const URL_ = "https://nuutfigyhjyqhtxotuln.supabase.co";
const KEY = "sb_publishable_jvBVaIs5ZYmOUuE8o28mqQ_RMipD5Xw";
const SCOPES = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/gmail.modify";
const sb = window.supabase.createClient(URL_, KEY, { auth: { storageKey: "myday-auth" } });
const byId = id => document.getElementById(id);
const fail = (code, message) => Object.assign(new Error(message || code), { code });

function askSignIn(text) {
  byId("signMsg").textContent = text || "Sign in to see your day.";
  byId("signin").hidden = false;
}
byId("signBtn").onclick = () => sb.auth.signInWithOAuth({
  provider: "google",
  options: { redirectTo: location.origin + location.pathname, scopes: SCOPES, queryParams: { access_type: "offline", prompt: "consent" } }
}).then(r => { if (r.error) askSignIn(r.error.message); });

async function helper(body) {
  const { data, error } = await sb.functions.invoke("myday-google", { body });
  if (error) {
    let why = "";
    try { why = (await error.context.json()).error; } catch (e) {}
    throw fail(why === "reconnect" ? "auth" : "helper", why || error.message);
  }
  return data;
}

let ready, userId = null, token = null, until = 0;
const session = new Promise(resolve => { ready = resolve; });
let started = false;
sb.auth.onAuthStateChange((event, s) => {
  // Supabase asks that other calls wait until this callback has returned.
  setTimeout(async () => {
    if (!s) { if (!started) askSignIn(); return; }
    userId = s.user.id;
    try {
      if (s.provider_refresh_token) await helper({ action: "save", refresh_token: s.provider_refresh_token });
      if (!started) { await googleToken(); started = true; byId("signin").hidden = true; ready(); }
    } catch (e) { askSignIn(e.code === "auth" ? "Please sign in with Google again." : "Sign-in didn't finish: " + e.message); }
  }, 0);
});

async function googleToken(fresh) {
  if (!fresh && token && Date.now() < until) return token;
  const r = await helper({ action: "token" });
  token = r.access_token; until = Date.now() + (r.expires_in - 120) * 1000;
  return token;
}
async function google(url, options = {}, again) {
  let t;
  try { t = await googleToken(again); }
  catch (e) { if (e.code === "auth") askSignIn("Please sign in with Google again."); throw e; }
  const res = await fetch("https://www.googleapis.com/" + url, { ...options, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" } });
  if (res.status === 401 && !again) return google(url, options, true);
  if (!res.ok) {
    let why = res.statusText;
    try { why = (await res.json()).error.message; } catch (e) {}
    throw fail("google_" + res.status, why);
  }
  return res.status === 204 ? {} : res.json();
}
const send = (url, method, body) => google(url, { method, body: body && JSON.stringify(body) });

/* ---- Calendar ---- */
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const cal = id => "calendar/v3/calendars/" + encodeURIComponent(id || "primary") + "/events";
function eventBody(i) {
  const b = {};
  if (i.summary !== undefined) b.summary = i.summary;
  if (i.location !== undefined) b.location = i.location;
  if (i.description !== undefined) b.description = i.description;
  if (i.startTime) b.start = { dateTime: i.startTime, timeZone: zone };
  if (i.endTime) b.end = { dateTime: i.endTime, timeZone: zone };
  return b;
}
const calendar = {
  async list_calendars() {
    const p = await google("calendar/v3/users/me/calendarList?maxResults=250");
    return { calendars: (p.items || []).map(c => ({ id: c.id, summary: c.summaryOverride || c.summary })) };
  },
  async list_events(i) {
    // Missouri House: read the Outlook link directly; use Google's slower copy only if that isn't possible.
    let stale = false;
    if (String(i.calendarId).endsWith("@import.calendar.google.com")) {
      try {
        const r = await helper({ action: "house", from: new Date(i.startTime).toISOString(), to: new Date(i.endTime).toISOString() });
        if (r.configured) return { events: r.events };
      } catch (e) { stale = true; }
    }
    const q = new URLSearchParams({ timeMin: new Date(i.startTime).toISOString(), timeMax: new Date(i.endTime).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: i.pageSize || 100 });
    if (i.pageToken) q.set("pageToken", i.pageToken);
    const p = await google(cal(i.calendarId) + "?" + q);
    return { events: p.items || [], nextPageToken: p.nextPageToken, stale };
  },
  create_event: i => send(cal(), "POST", eventBody(i)),
  update_event: i => send(cal() + "/" + encodeURIComponent(i.eventId) + "?sendUpdates=all", "PATCH", eventBody(i)),
  delete_event: i => send(cal() + "/" + encodeURIComponent(i.eventId) + "?sendUpdates=all", "DELETE")
};

/* ---- Gmail ---- */
const MAIL = "gmail/v1/users/me/";
const fromB64 = d => {
  const bytes = Uint8Array.from(atob(String(d || "").replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch (e) { return new TextDecoder("windows-1252").decode(bytes); }
};
function toB64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const wrap = b => b.replace(/.{76}/g, "$&\r\n");
const header = (m, name) => ((m.payload && m.payload.headers) || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || "";
function people(value) {
  return (value.match(/(?:"(?:\\.|[^"])*"|<[^>]*>|[^,])+/g) || []).map(part => {
    const m = part.match(/^\s*(.*?)\s*<([^>]*)>\s*$/);
    return m ? { displayName: m[1].replace(/^"|"$/g, ""), emailAddress: m[2] } : { displayName: "", emailAddress: part.trim() };
  }).filter(p => p.emailAddress);
}
function parts(p, out = { plain: "", html: "", files: [] }) {
  if (!p) return out;
  if (p.filename && p.body) out.files.push({ name: p.filename, type: p.mimeType, id: p.body.attachmentId, data: p.body.data, size: p.body.size || 0,
    inline: (p.headers || []).some(h => /^content-disposition$/i.test(h.name) && /^inline/i.test(h.value)) });
  else if (p.mimeType === "text/plain" && p.body?.data) out.plain += fromB64(p.body.data);
  else if (p.mimeType === "text/html" && p.body?.data) out.html += fromB64(p.body.data);
  (p.parts || []).forEach(c => parts(c, out));
  return out;
}
const htmlText = h => {
  const d = new DOMParser().parseFromString(h.replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "$&\n"), "text/html");
  d.querySelectorAll("style,script").forEach(n => n.remove());
  return d.body.textContent;
};
const readable = c => {
  const code = /<(!doctype|html|head|body|style|table|div|br|p)\b[^>]*>/i;
  if (c.plain.trim() && !code.test(c.plain)) return c.plain;
  return htmlText(c.html || c.plain);
};
function message(m) {
  const from = people(header(m, "From"))[0] || { emailAddress: "", displayName: "" };
  const c = parts(m.payload);
  return { id: m.id, threadId: m.threadId, sender: from.emailAddress, addressDisplayNames: [from], toRecipients: people(header(m, "To")).map(p => p.emailAddress),
    subject: header(m, "Subject"), snippet: m.snippet, date: new Date(Number(m.internalDate)).toISOString(), labelIds: m.labelIds || [], plaintextBody: readable(c), htmlBody: c.html,
    // Small pictures inside the message (logos and the like) are not listed as attachments.
    attachments: c.files.filter(f => !(f.inline && /^image\//.test(f.type) && f.size < 20000)).map(f => ({ name: f.name, type: f.type, id: f.id, data: f.data, size: f.size })) };
}
const encodeWord = t => /^[\x20-\x7e]*$/.test(t) ? t : (t.match(/.{1,20}/gu) || []).map(x => "=?UTF-8?B?" + toB64(x) + "?=").join("\r\n ");
const clean = t => String(t).replace(/[\r\n]+/g, " ");

async function signature() {
  try {
    const p = await google(MAIL + "settings/sendAs");
    const s = htmlText((p.sendAs || []).find(a => a.isDefault)?.signature || "").trim();
    return s ? "\n\n-- \n" + s : "";
  } catch (e) { return ""; }
}
function mime({ to, subject, text, extra = [], files = [] }) {
  const head = ["To: " + to.map(clean).join(", "), "Subject: " + encodeWord(clean(subject)), "MIME-Version: 1.0", ...extra];
  const body = ['Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap(toB64(text))];
  if (!files.length) return [...head, ...body].join("\r\n");
  const edge = "myday" + Date.now().toString(36);
  const out = [...head, 'Content-Type: multipart/mixed; boundary="' + edge + '"', "", "--" + edge, ...body];
  for (const f of files) {
    const name = encodeWord(clean(f.name).replace(/"/g, "'"));
    out.push("--" + edge, "Content-Type: " + (f.type || "application/octet-stream") + '; name="' + name + '"', 'Content-Disposition: attachment; filename="' + name + '"', "Content-Transfer-Encoding: base64", "", wrap(f.data.replace(/-/g, "+").replace(/_/g, "/")));
  }
  out.push("--" + edge + "--");
  return out.join("\r\n");
}
const deliver = (text, threadId) => send(MAIL + "messages/send", "POST", { raw: toB64(text).replace(/\+/g, "-").replace(/\//g, "_"), threadId });

const gmail = {
  async search_threads(i) {
    const p = await google(MAIL + "threads?" + new URLSearchParams({ q: i.query, maxResults: i.pageSize || 25 }));
    const threads = await Promise.all((p.threads || []).map(async t => {
      const full = await google(MAIL + "threads/" + t.id + "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject");
      return { id: t.id, messages: (full.messages || []).filter(m => !(m.labelIds || []).includes("DRAFT")).map(message) };
    }));
    return { threads };
  },
  async get_thread(i) {
    const p = await google(MAIL + "threads/" + i.threadId + "?format=full");
    return { messages: (p.messages || []).filter(m => !(m.labelIds || []).includes("DRAFT")).map(message) };
  },
  async get_attachment(i) { return google(MAIL + "messages/" + i.messageId + "/attachments/" + i.attachmentId); },
  trash_thread: i => send(MAIL + "threads/" + i.threadId + "/trash", "POST"),
  async send_message(i) { return deliver(mime({ to: i.to, subject: i.subject, text: i.body + await signature() })); },
  async reply(i) {
    const m = await google(MAIL + "messages/" + i.messageId + "?format=full");
    const subject = header(m, "Subject"), id = header(m, "Message-ID");
    const extra = id ? ["In-Reply-To: " + id, "References: " + (header(m, "References") + " " + id).trim()] : [];
    return deliver(mime({ to: i.to, subject: /^re:/i.test(subject) ? subject : "Re: " + subject, text: i.body + await signature(), extra }), m.threadId);
  },
  async forward(i) {
    const m = await google(MAIL + "messages/" + i.messageId + "?format=full");
    const c = parts(m.payload), subject = header(m, "Subject");
    const files = await Promise.all(c.files.map(async f => ({ ...f, data: f.data || (await google(MAIL + "messages/" + m.id + "/attachments/" + f.id)).data })));
    const quoted = "---------- Forwarded message ---------\nFrom: " + header(m, "From") + "\nDate: " + header(m, "Date") + "\nSubject: " + subject + "\nTo: " + header(m, "To") + "\n\n" + (c.plain || htmlText(c.html));
    return deliver(mime({ to: i.to, subject: /^fwd?:/i.test(subject) ? subject : "Fwd: " + subject, text: (i.forwardText || "") + await signature() + "\n\n" + quoted, files }));
  }
};

/* ---- Weather: National Weather Service, Maryville MO ---- */
const SPOT = "40.346,-94.872";
async function nws(url) {
  const res = await fetch(url, { headers: { Accept: "application/geo+json" } });
  if (!res.ok) throw fail("weather", "the weather service didn't answer");
  return res.json();
}
let links = null;
const forecast = async which => {
  links = links || (await nws("https://api.weather.gov/points/" + SPOT)).properties;
  return (await nws(links[which])).properties.periods;
};
function icon(words, day) {
  const w = words.toLowerCase().split(" then ")[0];
  if (/thunder/.test(w)) return 15;
  if (/snow|sleet|ice|freezing|flurr|wintry/.test(w)) return 22;
  if (/rain|shower|drizzle/.test(w)) return 18;
  if (/partly|mostly (sunny|clear)/.test(w)) return day ? 3 : 35;
  if (/cloud|overcast|fog/.test(w)) return 7;
  return day ? 1 : 33;
}
const half = p => ({ temperature: p.temperature, displayTemperature: p.temperature + "\u00b0", phrase: p.shortForecast, icon: icon(p.shortForecast, p.isDaytime), precip: (p.probabilityOfPrecipitation?.value || 0) + "%" });
function days(list) {
  const out = [], name = p => new Date(p.startTime).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  let i = 0;
  if (list[0] && !list[0].isDaytime) { out.push({ longDisplayDate: "Tonight", day: half(list[0]), night: half(list[0]) }); i = 1; }
  for (; i + 1 < list.length; i += 2) out.push({ longDisplayDate: name(list[i]), day: half(list[i]), night: half(list[i + 1]) });
  return out;
}
const weather = {
  async "widgets-current-claude"() {
    const [hours, alerts] = await Promise.all([forecast("forecastHourly"), nws("https://api.weather.gov/alerts/active?point=" + SPOT)]);
    const h = hours.find(p => new Date(p.endTime) > new Date()) || hours[0];
    return { alerts: alerts.features || [], currentConditions: { now: new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) + " (hourly forecast)",
      temperature: h.temperature + "\u00b0", phrase: h.shortForecast, iconCode: icon(h.shortForecast, h.isDaytime),
      extended: { wind: h.windDirection + " " + h.windSpeed, humidity: (h.relativeHumidity?.value ?? "?") + "%" } } };
  },
  async "widgets-daily-claude"() { return { dailyForecast: days(await forecast("forecast")) }; }
};

/* ---- To do list, kept in Supabase ---- */
let watcher = null, broken = null;
async function showTodos() {
  const { data, error } = await sb.from("myday_todos").select("id,text,done,made");
  if (error) { broken && broken(error); return; }
  watcher && watcher({ docs: data.map(d => ({ data: () => ({ ...d, made: Number(d.made) }) })) });
}
const check = r => { if (r.error) throw r.error; return showTodos(); };
const db = {
  collection: () => ({ onSnapshot(next, error) { watcher = next; broken = error; showTodos(); } }),
  doc: path => ({
    async set(d) { await check(await sb.from("myday_todos").upsert({ id: d.id, text: d.text, done: d.done, made: d.made })); },
    async delete() { await check(await sb.from("myday_todos").delete().eq("id", path.split("/").pop())); }
  })
};
document.addEventListener("visibilitychange", () => { if (!document.hidden && watcher) showTodos(); });

/* ---- Files on calendar events, kept private in Supabase ---- */
const bucket = () => sb.storage.from("myday-files");
const must = r => { if (r.error) throw r.error; return r.data; };
async function folder(eventId) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(eventId)));
  return userId + "/" + [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const KINDS = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif", webp: "image/webp", gif: "image/gif", txt: "text/plain" };
const files = {
  async list(eventId) {
    const dir = await folder(eventId);
    const found = must(await bucket().list(dir)) || [];
    return Promise.all(found.map(async f => ({ name: f.name, path: dir + "/" + f.name, url: must(await bucket().createSignedUrl(dir + "/" + f.name, 3600)).signedUrl })));
  },
  // Which of these events have at least one file.
  async marked(eventIds) {
    const have = new Set((must(await bucket().list(userId, { limit: 1000 })) || []).map(f => f.name));
    const out = [];
    for (const id of eventIds) if (have.has((await folder(id)).split("/")[1])) out.push(id);
    return out;
  },
  async add(eventId, file) {
    const dot = file.name.lastIndexOf("."), ext = file.name.slice(dot + 1).toLowerCase(), type = KINDS[ext];
    if (!type) throw new Error("Only PDFs, pictures and text files can be added.");
    if (file.size > 10485760) throw new Error("That file is over 10 MB.");
    const name = (file.name.slice(0, dot).replace(/[^A-Za-z0-9 ._-]+/g, " ").trim().slice(0, 80) || "file") + "." + ext;
    must(await bucket().upload((await folder(eventId)) + "/" + name, file, { contentType: type, upsert: true }));
  },
  async remove(paths) { if (paths.length) must(await bucket().remove(paths)); },
  async removeAll(eventId) { await files.remove((await files.list(eventId)).map(f => f.path)); }
};

const servers = { "Google Calendar": calendar, Gmail: gmail, "AccuWeather\u00ae": weather };
const mcp = { async callTool(server, tool, input) { await session; return { payload: await servers[server][tool](input || {}) }; } };
window.claude = {
  async use(name) {
    if (name === "news") { await session; return () => helper({ action: "news" }); }
    if (name === "mcp") return mcp;
    await session;
    if (name === "files") return files;
    return name === "db" ? db : name === "user" ? { id: async () => userId } : null;
  }
};
})();

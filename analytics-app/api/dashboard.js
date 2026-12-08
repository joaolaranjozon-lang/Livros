const crypto = require("node:crypto");

const TZ = "Europe/Berlin";
const PROPERTY = process.env.GA4_PROPERTY_ID || "567522129";
const SITE = (process.env.GOATCOUNTER_SITE || "diamantino").trim();
const dashboardCache = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function localDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function shiftDate(date, days) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function offsetAt(date, hour = 0) {
  const d = new Date(date + "T" + String(hour).padStart(2, "0") + ":00:00Z");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, timeZoneName: "longOffset"
  }).formatToParts(d);
  const raw = parts.find(x => x.type === "timeZoneName")?.value || "GMT+00:00";
  const m = raw.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}
function localMidnightISO(date) {
  const offset = offsetAt(date, 0);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return date + "T00:00:00" + sign +
    String(Math.floor(abs / 60)).padStart(2, "0") + ":" +
    String(abs % 60).padStart(2, "0");
}
function rows(data, dimensions, metrics) {
  return (data.rows || []).map(row => ({
    ...Object.fromEntries(dimensions.map((key, i) =>
      [key, row.dimensionValues?.[i]?.value || ""])),
    ...Object.fromEntries(metrics.map((key, i) =>
      [key, Number(row.metricValues?.[i]?.value || 0)]))
  }));
}
function reconcileSourceSessions(sourceRows, totalSessions) {
  const sourceSessionsReported = sourceRows.reduce((sum, item) => sum + item.sessions, 0);
  const sourceUnassignedSessions = sourceRows
    .filter(item => String(item.name).toLowerCase() === "(not set)")
    .reduce((sum, item) => sum + item.sessions, 0);
  const sourceAttributedSessions = sourceSessionsReported - sourceUnassignedSessions;
  return {
    sourceSessionsReported,
    sourceAttributedSessions,
    sourceUnassignedSessions,
    sourceSessionDelta: sourceSessionsReported - totalSessions,
    sourceAttributedSessionDelta: sourceAttributedSessions - totalSessions
  };
}
function addCampaignClick(clicks, platform, key, count) {
  const target = clicks[platform];
  if (!target) throw new Error("Unknown campaign click metric platform.");
  const value = Number(count || 0);
  target[key] = platform === "goatcounter"
    ? Math.max(Number(target[key] || 0), value)
    : Number(target[key] || 0) + value;
}
function campaignSlug(value) {
  return String(value || "livro").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "livro";
}
async function goat(path, params) {
  const url = new URL("https://" + SITE + ".goatcounter.com/api/v0" + path);
  for (const [key, value] of Object.entries(params || {})) {
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  let response;
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch(url, {
      headers: {
        Authorization: "Bearer " + process.env.GOATCOUNTER_API_TOKEN,
        Accept: "application/json"
      }
    });
    if (response.status !== 429) break;
    const retryAfter = Number(response.headers.get("retry-after") || 0);
    await delay(Math.max(retryAfter * 1000, 1200 * (attempt + 1)));
  }
  if (!response.ok) throw new Error("GoatCounter API status " + response.status);
  return response.json();
}
async function goatHits(params) {
  const allHits = [];
  const excluded = new Set();
  for (let page = 0; page < 100; page++) {
    const query = { ...params, limit: 100 };
    if (excluded.size) query.exclude_paths = Array.from(excluded);
    const result = await goat("/stats/hits", query);
    const hits = result.hits || [];
    allHits.push(...hits);
    if (!result.more) return { ...result, hits: allHits, more: false };
    let added = 0;
    for (const hit of hits) {
      if (hit.path_id !== undefined && hit.path_id !== null) {
        const id = String(hit.path_id);
        if (!excluded.has(id)) {
          excluded.add(id);
          added++;
        }
      }
    }
    if (!added) {
      throw new Error("GoatCounter pagination stopped before all hit paths were retrieved.");
    }
    await delay(700);
  }
  throw new Error("GoatCounter hit pagination exceeded the safety limit.");
}
async function goatStats(path, params) {
  const allStats = [];
  for (let offset = 0; offset < 10000; offset += 100) {
    const result = await goat("/stats/" + path, { ...params, limit: 100, offset });
    allStats.push(...(result.stats || []));
    if (!result.more) return { ...result, stats: allStats, more: false };
    await delay(300);
  }
  throw new Error("GoatCounter " + path + " pagination exceeded the safety limit.");
}
function b64url(value) {
  return Buffer.from(value).toString("base64url");
}
async function googleToken() {
  const info = JSON.parse(process.env.GA4_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: info.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: info.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + payload;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const assertion = unsigned + "." + signer.sign(info.private_key, "base64url");
  const response = await fetch(info.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  if (!response.ok) throw new Error("Google authentication status " + response.status);
  return (await response.json()).access_token;
}
async function gaReport(token, dimensions, metrics, start, end, realtime = false) {
  const url = realtime
    ? "https://analyticsdata.googleapis.com/v1beta/properties/" + PROPERTY + ":runRealtimeReport"
    : "https://analyticsdata.googleapis.com/v1beta/properties/" + PROPERTY + ":runReport";
  const body = realtime
    ? { metrics: metrics.map(name => ({ name })), dimensions: dimensions.map(name => ({ name })),
        minuteRanges: [{ startMinutesAgo: 29, endMinutesAgo: 0 }], limit: 100 }
    : { dateRanges: [{ startDate: start, endDate: end }],
        dimensions: dimensions.map(name => ({ name })),
        metrics: metrics.map(name => ({ name })), limit: 1000 };
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("GA4 API status " + response.status);
  return response.json();
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Método não permitido." });
  }
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host !== host) return res.status(403).json({ error: "Origem não autorizada." });
    } catch {
      return res.status(403).json({ error: "Origem não autorizada." });
    }
  }
  if (!process.env.GOATCOUNTER_API_TOKEN || !process.env.GA4_SERVICE_ACCOUNT_JSON) {
    return res.status(503).json({ error: "As integrações ainda não estão configuradas no servidor." });
  }
  const range = String(req.query.range || "30d");
  const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : 0;
  if (!days) return res.status(400).json({ error: "Período inválido." });
  const cached = dashboardCache.get(range);
  if (cached && Date.now() - cached.at < 60_000) {
    return res.status(200).json(cached.payload);
  }

  try {
    const today = localDate();
    const start = shiftDate(today, -(days - 1));
    const endExclusive = shiftDate(today, 1);
    const gcParams = { start: localMidnightISO(start), end: localMidnightISO(endExclusive) };

    // GoatCounter may throttle bursts. Fetch sequentially and reuse the result briefly.
    const total = await goat("/stats/total", gcParams);
    await delay(700);
    const hits = await goatHits(gcParams);
    await delay(700);
    const refs = await goatStats("toprefs", gcParams);
    await delay(700);
    const campaigns = await goatStats("campaigns", gcParams);
    await delay(700);
    const countries = await goatStats("locations", gcParams);

    const token = await googleToken();
    const [totals, daily, sources, gaCampaigns, campaignEvents, countriesGa, cityCountry, live, liveEvents, readingEvents] = await Promise.all([
      gaReport(token, [], ["sessions", "activeUsers", "screenPageViews", "eventCount"], start, today),
      gaReport(token, ["date"], ["sessions", "activeUsers", "screenPageViews"], start, today),
      gaReport(token, ["sessionSource"], ["sessions"], start, today),
      gaReport(token, ["sessionSource", "sessionMedium", "sessionCampaignName", "landingPagePlusQueryString"], ["sessions"], start, today),
      // Campaign attribution for traffic and book actions.
      gaReport(token, ["sessionSource", "sessionMedium", "sessionCampaignName", "eventName"], ["eventCount", "totalUsers"], start, today),
      gaReport(token, ["country"], ["activeUsers", "sessions"], start, today),
      gaReport(token, ["country", "city"], ["activeUsers", "sessions"], start, today),
      gaReport(token, ["unifiedScreenName", "country"], ["activeUsers"], start, today, true),
      // Realtime event names let us verify fresh reading events before standard reports process the day.
      gaReport(token, ["eventName"], ["eventCount"], start, today, true),
      // Event-only breakdown: totalUsers is not summed across source/campaign rows.
      gaReport(token, ["eventName"], ["eventCount", "totalUsers"], start, today)
    ]);

    const metrics = totals.rows?.[0]?.metricValues || [];
    const ga = {
      sessions: Number(metrics[0]?.value || 0),
      activeUsers: Number(metrics[1]?.value || 0),
      pageviews: Number(metrics[2]?.value || 0),
      eventCount: Number(metrics[3]?.value || 0)
    };
    const goatVisitors = Number(total.total || 0);
    const goatEventVisitors = Number(total.total_events || 0);
    const hitRows = hits.hits || hits.stats || [];
    const pageRows = hitRows.filter(x => x.event !== true).map(x => ({
      name: x.path || x.name || "(sem página)", count: Number(x.count || 0)
    }));
    const eventRows = hitRows.filter(x => x.event === true).map(x => ({
      name: x.path || x.name || "(evento sem nome)", count: Number(x.count || 0)
    }));
    // GoatCounter's stats/hits count visitors per path/event, not raw pageview/event totals.

    const sparseDaily = rows(daily, ["date"], ["sessions", "activeUsers", "screenPageViews"]);
    const dailyByDate = new Map(sparseDaily.map(x => {
      const date = String(x.date).length === 8
        ? String(x.date).slice(0,4) + "-" + String(x.date).slice(4,6) + "-" + String(x.date).slice(6,8)
        : String(x.date);
      return [date, { date, sessions: x.sessions, activeUsers: x.activeUsers, pageviews: x.screenPageViews }];
    }));
    const completeDaily = [];
    for (let day = start; day <= today; day = shiftDate(day, 1)) {
      completeDaily.push(dailyByDate.get(day) || { date: day, sessions: null, activeUsers: null, pageviews: null });
    }

    const countryTotals = rows(countriesGa, ["name"], ["activeUsers", "sessions"]);
    const cityRows = rows(cityCountry, ["country", "city"], ["activeUsers", "sessions"]);
    const locations = countryTotals.map(country => ({
      country: country.name || "País não identificado",
      users: country.activeUsers,
      sessions: country.sessions,
      cities: cityRows
        .filter(city => city.country === country.name)
        .map(city => ({ name: city.city || "Cidade não identificada", users: city.activeUsers, sessions: city.sessions }))
        .sort((a, b) => b.users - a.users)
    })).sort((a, b) => b.users - a.users);

    const sourceRows = rows(sources, ["name"], ["sessions"]);
    const sourceReconciliation = reconcileSourceSessions(sourceRows, ga.sessions);
    const gaReadingEvents = rows(readingEvents, ["eventName"], ["eventCount", "totalUsers"]);
    const gaEventMap = new Map(gaReadingEvents.map(item => [item.eventName, item]));
    const gaEvent = name => {
      const item = gaEventMap.get(name);
      return item ? { ...item, observed: true } : { eventName: name, eventCount: 0, totalUsers: 0, observed: false };
    };
    const goatEvent = name => {
      const item = eventRows.find(row => row.name === name);
      return { visitors: Number(item?.count || 0), observed: !!item };
    };
    const goatAuthorPage = pageRows.find(row => /^\/Livros\/?$|^\/Livros\/index\.html$/i.test(row.name));
    const readingProgressRows = eventRows.map(row => {
      const match = String(row.name || "").match(/^livro-(pt|de)-online-p(\d{2})$/i);
      return match ? { language: match[1].toLowerCase(), page: Number(match[2]), visitors: Number(row.count || 0) } : null;
    }).filter(Boolean).sort((a,b) => a.language.localeCompare(b.language) || a.page-b.page);
    const gaProgressRows = gaReadingEvents.map(row => {
      const match = String(row.eventName || "").match(/^book_read_progress_(pt|de)_p(\d{2})$/i);
      return match ? { language: match[1].toLowerCase(), page: Number(match[2]), events: row.eventCount, users: row.totalUsers } : null;
    }).filter(Boolean).sort((a,b) => a.language.localeCompare(b.language) || a.page-b.page);
    const reading = {
      goatcounter: {
        authorPageVisitors: Number(goatAuthorPage?.count || 0),
        onlineOpens: { pt: goatEvent("livro-pt-aberto"), de: goatEvent("livro-de-aberto") },
        starts: { pt: goatEvent("inicio-leitura-pt"), de: goatEvent("inicio-leitura-de") },
        completions: { pt: goatEvent("livro-pt-online-fim"), de: goatEvent("livro-de-online-fim") },
        pdfClicks: { pt: goatEvent("pdf-clique-pt"), de: goatEvent("pdf-clique-de") },
        progressByPage: readingProgressRows
      },
      ga4: {
        onlineOpens: { pt: gaEvent("book_open_online_pt"), de: gaEvent("book_open_online_de") },
        starts: { pt: gaEvent("book_read_start_pt"), de: gaEvent("book_read_start_de") },
        completions: { pt: gaEvent("book_read_complete_online_pt"), de: gaEvent("book_read_complete_online_de") },
        pdfClicks: { pt: gaEvent("book_click_pdf_pt"), de: gaEvent("book_click_pdf_de") },
        progressByPage: gaProgressRows,
        realtimeEvents: rows(liveEvents, ["eventName"], ["eventCount"])
          .filter(item => /book_open_online_|book_read_start_|book_read_progress_|book_read_complete_online_/.test(String(item.eventName || "")))
      },
      definitions: {
        goatcounter: "Visitantes associados a cada evento/caminho; não são utilizadores únicos globais.",
        ga4: "Contagem de eventos e utilizadores por nome de evento; utilizadores não devem ser somados entre páginas."
      }
    };
    const payload = {
      generated_at: new Date().toISOString(),
      period: { start, end: today },
      reading,
      goatcounter: {
        // GoatCounter reports visitor counts, not raw pageview or event totals.
        visitors: goatVisitors, eventVisitors: goatEventVisitors, total: goatVisitors,
        pages: pageRows,
        sources: (refs.stats || []).map(x => ({
          name: x.name || x.id || "Desconhecido", count: Number(x.count || 0)
        })),
        campaigns: (campaigns.stats || []).map(x => ({
          name: x.name || x.id || "Sem campanha", count: Number(x.count || 0)
        })),
        countries: (countries.stats || []).map(x => ({
          name: x.name || x.id || "Desconhecido", count: Number(x.count || 0)
        })),
        eventRows
      },
      ga4: {
        ...ga,
        daily: completeDaily,
        daysWithData: sparseDaily.length,
        daysInPeriod: completeDaily.length,
        ...sourceReconciliation,
        sources: sourceRows,
        campaigns: (() => {
          const grouped = new Map();
          for (const item of rows(gaCampaigns, ["source", "medium", "name", "landingPage"], ["sessions"])) {
            const key = item.source + "\\u0000" + campaignSlug(item.name);
            if (!grouped.has(key)) grouped.set(key, {
              source: item.source, name: item.name, mediums: [], sessions: 0, pageviews: 0,
              landingEvents: 0, legacyLandingEvents: 0, instagramProfileClicks: 0, instagramProfileClickUsers: 0, instagramProfileVisitorsGoatCounter: 0,
              clicks: { ga4: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0, pdfUnknown: 0 }, goatcounter: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0 } },
              landingPages: []
            });
            const group = grouped.get(key);
            if (item.medium && !group.mediums.includes(item.medium)) group.mediums.push(item.medium);
            group.sessions += item.sessions;
            if (item.landingPage && item.landingPage !== "(not set)" && !group.landingPages.includes(item.landingPage)) {
              group.landingPages.push(item.landingPage);
            }
          }
          for (const event of rows(campaignEvents, ["source", "medium", "name", "eventName"], ["eventCount", "totalUsers"])) {
            const key = event.source + "\\u0000" + campaignSlug(event.name);
            if (!grouped.has(key)) grouped.set(key, {
              source: event.source, name: event.name, mediums: [], sessions: 0, pageviews: 0,
              landingEvents: 0, legacyLandingEvents: 0, instagramProfileClicks: 0,
              instagramProfileClickUsers: 0, instagramProfileVisitorsGoatCounter: 0,
              clicks: { ga4: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0, pdfUnknown: 0 }, goatcounter: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0 } }, landingPages: []
            });
            const group = grouped.get(key);
            if (event.medium && !group.mediums.includes(event.medium)) group.mediums.push(event.medium);
            if (event.eventName === "page_view") group.pageviews += event.eventCount;
            else if (event.eventName === "campaign_landing") group.legacyLandingEvents += event.eventCount;
            else if (/^campaign_landing_/i.test(event.eventName)) group.landingEvents += event.eventCount;
            else if (event.eventName === "click_instagram_profile") {
              group.instagramProfileClicks += event.eventCount;
              group.instagramProfileClickUsers += event.totalUsers;
            }
            else if (event.eventName === "click_book_pdf") addCampaignClick(group.clicks, "ga4", "pdfUnknown", event.eventCount);
            else if (event.eventName === "book_click_online_pt") addCampaignClick(group.clicks, "ga4", "onlinePT", event.eventCount);
            else if (event.eventName === "book_click_pdf_pt") addCampaignClick(group.clicks, "ga4", "pdfPT", event.eventCount);
            else if (event.eventName === "book_click_online_de") addCampaignClick(group.clicks, "ga4", "onlineDE", event.eventCount);
            else if (event.eventName === "book_click_pdf_de") addCampaignClick(group.clicks, "ga4", "pdfDE", event.eventCount);
          }

          // GoatCounter records visitor counts for its own event paths. Keep these
          // values separate from GA4 event counts because the units differ.
          for (const event of eventRows) {
            const match = String(event.name || "").match(/^campanha-(whatsapp|instagram|facebook|google)-(.+)-livro-(pt|de)-(online|pdf)$/i);
            if (!match) continue;
            const source = match[1].toLowerCase();
            const name = match[2];
            const edition = match[3].toLowerCase();
            const action = match[4].toLowerCase();
            const key = source + "\\u0000" + campaignSlug(name);
            if (!grouped.has(key)) grouped.set(key, {
              source, name, mediums: [], sessions: 0, pageviews: 0, landingEvents: 0, legacyLandingEvents: 0, instagramProfileClicks: 0,
              instagramProfileClickUsers: 0, instagramProfileVisitorsGoatCounter: 0,
              clicks: { ga4: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0, pdfUnknown: 0 }, goatcounter: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0 } }, landingPages: []
            });
            const group = grouped.get(key);
            const clickKey = (action === "online" ? "online" : "pdf") + (edition === "pt" ? "PT" : "DE");
            addCampaignClick(group.clicks, "goatcounter", clickKey, event.count);
          }

          // GoatCounter reports visitors per event path; keep this separate from GA4 clicks/users.
          for (const event of eventRows) {
            const match = String(event.name || "").match(/^instagram-click-(whatsapp|instagram|facebook|google)-(.+)$/i);
            if (!match) continue;
            const source = match[1].toLowerCase();
            const campaign = match[2].toLowerCase();
            let group = Array.from(grouped.values()).find(item =>
              item.source === source && campaignSlug(item.name) === campaign
            );
            if (!group) {
              const key = source + "\\u0000" + campaign;
              if (!grouped.has(key)) grouped.set(key, {
                source, name: campaign, mediums: [], sessions: 0, pageviews: 0,
                landingEvents: 0, legacyLandingEvents: 0, instagramProfileClicks: 0,
                instagramProfileClickUsers: 0, instagramProfileVisitorsGoatCounter: 0,
                clicks: { ga4: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0, pdfUnknown: 0 }, goatcounter: { onlinePT: 0, pdfPT: 0, onlineDE: 0, pdfDE: 0 } },
                landingPages: []
              });
              group = grouped.get(key);
            }
            group.instagramProfileVisitorsGoatCounter += Number(event.count || 0);
          }
          return Array.from(grouped.values()).sort((a,b) => b.sessions - a.sessions);
        })(),
        countries: countryTotals,
        locations,
        realtime: rows(live, ["page", "country"], ["activeUsers"])
      },
      reconciliation: {
        note: "As métricas das plataformas têm definições diferentes e não são diretamente comparáveis.",
        goatcounterVisitors: goatVisitors,
        ga4ActiveUsers: ga.activeUsers,
        ga4Pageviews: ga.pageviews,
        goatcounterEventVisitors: goatEventVisitors,
        ga4SourceSessionsReported: sourceReconciliation.sourceSessionsReported,
        ga4SourceSessionDelta: sourceReconciliation.sourceSessionDelta,
        ga4SourceAttributedSessionDelta: sourceReconciliation.sourceAttributedSessionDelta,
        ga4DaysWithData: sparseDaily.length,
        ga4DaysInPeriod: completeDaily.length
      }
    };
    const ga4EventAudit = rows(campaignEvents, ["source", "medium", "name", "eventName"], ["eventCount", "totalUsers"])
      .filter(item => /book|campaign|reading|preview|pdf|online|visualiza|leitura/i.test(String(item.eventName || "")))
      .reduce((acc, item) => {
        const name = String(item.eventName || "(not set)");
        acc[name] = (acc[name] || 0) + Number(item.eventCount || 0);
        return acc;
      }, {});
    console.info("GA4 tracked reading events:", JSON.stringify(ga4EventAudit));
    console.info("GA4 source session audit:", JSON.stringify({ totalSessions: ga.sessions, sourceRows, reconciliation: sourceReconciliation }));
    console.info("Analytics data loaded:", JSON.stringify({
      range,
      goatcounter: { visitors: goatVisitors, eventVisitors: goatEventVisitors, pagePaths: pageRows.length, eventPaths: eventRows.length, sources: refs.stats?.length || 0, campaigns: campaigns.stats?.length || 0 },
      ga4: { sessions: ga.sessions, activeUsers: ga.activeUsers, pageviews: ga.pageviews, events: ga.eventCount, activeDays: sparseDaily.length, dailyRows: completeDaily.length, campaignRows: gaCampaigns.rows?.length || 0, campaignEventRows: campaignEvents.rows?.length || 0 },
      eventAudit: {
        goatcounter: eventRows.map(item => ({ name: item.name, count: item.count })),
        ga4: (() => {
          const totals = new Map();
          for (const item of rows(campaignEvents, ["source", "medium", "name", "eventName"], ["eventCount"])) {
            const eventName = String(item.eventName || "(not set)");
            totals.set(eventName, (totals.get(eventName) || 0) + Number(item.eventCount || 0));
          }
          return Array.from(totals, ([eventName, eventCount]) => ({ eventName, eventCount }))
            .sort((a, b) => b.eventCount - a.eventCount);
        })()
      }
    }));
    dashboardCache.set(range, { at: Date.now(), payload });
    return res.status(200).json(payload);
  } catch (error) {
    console.error("Analytics API failure:", error.message);
    return res.status(502).json({ error: "Falha ao obter dados. Verificar as integrações no servidor." });
  }
};
module.exports.reconcileSourceSessions = reconcileSourceSessions;
module.exports.addCampaignClick = addCampaignClick;
module.exports.campaignSlug = campaignSlug;

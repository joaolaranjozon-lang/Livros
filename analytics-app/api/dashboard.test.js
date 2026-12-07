const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("./dashboard.js");

function response() {
  return {
    code: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

test("rejects methods other than GET", async () => {
  const res = response();
  await handler({ method: "POST", headers: {}, query: {} }, res);
  assert.equal(res.code, 405);
  assert.equal(res.headers.Allow, "GET");
});

test("reports missing server credentials without calling external APIs", async () => {
  const oldGoat = process.env.GOATCOUNTER_API_TOKEN;
  const oldGa = process.env.GA4_SERVICE_ACCOUNT_JSON;
  delete process.env.GOATCOUNTER_API_TOKEN;
  delete process.env.GA4_SERVICE_ACCOUNT_JSON;
  const oldFetch = global.fetch;
  global.fetch = async () => { throw new Error("External API must not be called"); };
  try {
    const res = response();
    await handler({ method: "GET", headers: { host: "analytics.example" }, query: { range: "30d" } }, res);
    assert.equal(res.code, 503);
    assert.match(res.body.error, /integrações ainda não estão configuradas/);
  } finally {
    global.fetch = oldFetch;
    if (oldGoat === undefined) delete process.env.GOATCOUNTER_API_TOKEN; else process.env.GOATCOUNTER_API_TOKEN = oldGoat;
    if (oldGa === undefined) delete process.env.GA4_SERVICE_ACCOUNT_JSON; else process.env.GA4_SERVICE_ACCOUNT_JSON = oldGa;
  }
});

test("rejects an unsupported reporting period before external calls", async () => {
  const oldGoat = process.env.GOATCOUNTER_API_TOKEN;
  const oldGa = process.env.GA4_SERVICE_ACCOUNT_JSON;
  process.env.GOATCOUNTER_API_TOKEN = "test-token";
  process.env.GA4_SERVICE_ACCOUNT_JSON = "{}";
  const oldFetch = global.fetch;
  global.fetch = async () => { throw new Error("External API must not be called"); };
  try {
    const res = response();
    await handler({ method: "GET", headers: { host: "analytics.example" }, query: { range: "all" } }, res);
    assert.equal(res.code, 400);
    assert.match(res.body.error, /Período inválido/);
  } finally {
    global.fetch = oldFetch;
    if (oldGoat === undefined) delete process.env.GOATCOUNTER_API_TOKEN; else process.env.GOATCOUNTER_API_TOKEN = oldGoat;
    if (oldGa === undefined) delete process.env.GA4_SERVICE_ACCOUNT_JSON; else process.env.GA4_SERVICE_ACCOUNT_JSON = oldGa;
  }
});

test("rejects cross-origin browser requests", async () => {
  const res = response();
  await handler({
    method: "GET",
    headers: { host: "analytics.example", origin: "https://attacker.example" },
    query: { range: "30d" }
  }, res);
  assert.equal(res.code, 403);
  assert.match(res.body.error, /Origem não autorizada/);
});


test("does not flag unassigned GA4 sessions as an attributed-source mismatch", () => {
  const result = handler.reconcileSourceSessions([
    { name: "google", sessions: 30 },
    { name: "instagram", sessions: 17 },
    { name: "(not set)", sessions: 6 }
  ], 47);
  assert.equal(result.sourceSessionsReported, 53);
  assert.equal(result.sourceAttributedSessions, 47);
  assert.equal(result.sourceUnassignedSessions, 6);
  assert.equal(result.sourceSessionDelta, 6);
  assert.equal(result.sourceAttributedSessionDelta, 0);
});

test("reports a real mismatch in attributed GA4 source sessions", () => {
  const result = handler.reconcileSourceSessions([
    { name: "google", sessions: 30 },
    { name: "instagram", sessions: 15 },
    { name: "(not set)", sessions: 6 }
  ], 47);
  assert.equal(result.sourceAttributedSessions, 45);
  assert.equal(result.sourceAttributedSessionDelta, -2);
});


test("keeps GA4 event counts separate from GoatCounter visitor counts", () => {
  const clicks = {
    ga4: { onlinePT: 2, pdfPT: 0 },
    goatcounter: { onlinePT: 4, pdfPT: 0 }
  };
  handler.addCampaignClick(clicks, "ga4", "onlinePT", 3);
  handler.addCampaignClick(clicks, "goatcounter", "onlinePT", 6);
  handler.addCampaignClick(clicks, "ga4", "pdfPT", 2);
  handler.addCampaignClick(clicks, "goatcounter", "pdfPT", 1);
  assert.deepEqual(clicks, {
    ga4: { onlinePT: 5, pdfPT: 2 },
    goatcounter: { onlinePT: 6, pdfPT: 1 }
  });
});


test("normalizes campaign names for Instagram click attribution", () => {
  assert.equal(handler.campaignSlug("(organic)"), "organic");
  assert.equal(handler.campaignSlug("Livro"), "livro");
  assert.equal(handler.campaignSlug("Campanha de Verão"), "campanha-de-verao");
});

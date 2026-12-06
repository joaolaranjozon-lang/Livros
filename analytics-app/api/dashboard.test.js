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

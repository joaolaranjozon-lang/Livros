/**
 * Diamantino Analytics API — Cloudflare Worker
 * Bind secrets: GOATCOUNTER_API_TOKEN, GA4_SERVICE_ACCOUNT_JSON
 * Optional vars: GOATCOUNTER_SITE=diamantino, GA4_PROPERTY_ID=567522129
 * Protect the Worker route with Cloudflare Access before deployment.
 */
const TZ = "Europe/Berlin";
const cors = (origin, allowed) => ({
  "Access-Control-Allow-Origin": origin && origin === allowed ? origin : "null",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
});
function localDate(d = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", {timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(d);
  const o = Object.fromEntries(p.map(x=>[x.type,x.value]));
  return `${o.year}-${o.month}-${o.day}`;
}
function shiftDate(date, days) {
  const d = new Date(date+"T12:00:00Z"); d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}
function offsetAt(date, hour) {
  const d = new Date(date+"T"+String(hour).padStart(2,"0")+":00:00Z");
  const parts = new Intl.DateTimeFormat("en-US",{timeZone:TZ,timeZoneName:"longOffset"}).formatToParts(d);
  const raw = parts.find(x=>x.type==="timeZoneName")?.value || "GMT+00:00";
  const m = raw.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!m) return 0;
  return (m[1]==="-"?-1:1)*(Number(m[2])*60+Number(m[3]));
}
function localMidnightISO(date) {
  // UTC 00:00 is before the Europe/Berlin DST transition on transition days,
  // so it gives the correct offset for that date's local midnight.
  const off=offsetAt(date,0), sign=off<0?"-":"+";
  const abs=Math.abs(off), hh=String(Math.floor(abs/60)).padStart(2,"0"), mm=String(abs%60).padStart(2,"0");
  return `${date}T00:00:00${sign}${hh}:${mm}`;
}
function json(data,status=200,headers={}) {
  return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers}});
}
function toRows(data, dims, mets) {
  return (data.rows||[]).map(row=>({
    ...Object.fromEntries(dims.map((k,i)=>[k,row.dimensionValues?.[i]?.value||""])),
    ...Object.fromEntries(mets.map((k,i)=>[k,Number(row.metricValues?.[i]?.value||0)]))
  }));
}
async function googleAccessToken(serviceJson) {
  const info=JSON.parse(serviceJson);
  const enc=new TextEncoder();
  const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
  const pem=info.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"");
  const binary=Uint8Array.from(atob(pem),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey("pkcs8",binary,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const now=Math.floor(Date.now()/1000);
  const head=btoa(JSON.stringify({alg:"RS256",typ:"JWT"})).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
  const body=btoa(JSON.stringify({iss:info.client_email,scope:"https://www.googleapis.com/auth/analytics.readonly",aud:info.token_uri||"https://oauth2.googleapis.com/token",iat:now,exp:now+3600})).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
  const unsigned=head+"."+body;
  const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,enc.encode(unsigned));
  const assertion=unsigned+"."+b64url(sig);
  const response=await fetch(info.token_uri||"https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})});
  if(!response.ok) throw new Error("Falha na autenticação Google: "+response.status);
  return (await response.json()).access_token;
}
async function goat(env,path,params) {
  const site=(env.GOATCOUNTER_SITE||"diamantino").trim();
  const url=new URL("https://"+site+".goatcounter.com/api/v0"+path);
  for(const [k,v] of Object.entries(params||{})) url.searchParams.set(k,v);
  const res=await fetch(url,{headers:{Authorization:"Bearer "+env.GOATCOUNTER_API_TOKEN,Accept:"application/json"}});
  if(!res.ok) throw new Error("GoatCounter "+path+": "+res.status);
  return res.json();
}
async function gaReport(token,property,dimensions,metrics,start,end) {
  const url="https://analyticsdata.googleapis.com/v1beta/properties/"+property+":runReport";
  const body={dateRanges:[{startDate:start,endDate:end}],dimensions:dimensions.map(name=>({name})),metrics:metrics.map(name=>({name})),limit:1000};
  const res=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!res.ok) throw new Error("GA4: "+res.status);
  return res.json();
}
async function realtime(token,property) {
  const url="https://analyticsdata.googleapis.com/v1beta/properties/"+property+":runRealtimeReport";
  const res=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({metrics:[{name:"activeUsers"}],dimensions:[{name:"unifiedScreenName"},{name:"country"}],minuteRanges:[{startMinutesAgo:29,endMinutesAgo:0}],limit:100})});
  if(!res.ok) return [];
  return toRows(await res.json(),["page","country"],["activeUsers"]);
}
export default {
 async fetch(request,env) {
  const allowed=env.ALLOWED_ORIGIN||"";
  const origin=request.headers.get("Origin")||"";
  const headers=cors(origin,allowed);
  if(!allowed) return json({error:"ALLOWED_ORIGIN não está configurado."},503,headers);
  if(request.method==="OPTIONS") return new Response(null,{status:origin===allowed?204:403,headers});
  const url=new URL(request.url);
  if(url.pathname!=="/api/dashboard"||request.method!=="GET") return json({error:"Not found"},404,headers);
  if(allowed && origin!==allowed) return json({error:"Origin não autorizado"},403,headers);
  if(!env.GOATCOUNTER_API_TOKEN||!env.GA4_SERVICE_ACCOUNT_JSON) return json({error:"Secrets de integração não configurados"},503,headers);
  const range=url.searchParams.get("range")||"30d";
  const days=range==="7d"?7:range==="90d"?90:range==="30d"?30:0;
  if(!days) return json({error:"Período inválido"},400,headers);
  try {
   const today=localDate(), start=shiftDate(today,-(days-1)), end=shiftDate(today,1);
   const gcStart=localMidnightISO(start),gcEnd=localMidnightISO(end);
   const params={start:gcStart,end:gcEnd};
   const [gt,hits,refs,campaigns,countries]=await Promise.all([
    goat(env,"/stats/total",params),
    goat(env,"/stats/hits",{...params,limit:"100"}),
    goat(env,"/stats/toprefs",params),
    goat(env,"/stats/campaigns",params),
    goat(env,"/stats/locations",params)
   ]);
   const token=await googleAccessToken(env.GA4_SERVICE_ACCOUNT_JSON);
   const property=env.GA4_PROPERTY_ID||"567522129";
   const [totals,daily,sources,camps,cities,live]=await Promise.all([
    gaReport(token,property,[],["sessions","activeUsers","screenPageViews","eventCount"],start,today),
    gaReport(token,property,["date"],["sessions","activeUsers","screenPageViews"],start,today),
    gaReport(token,property,["sessionSource"],["sessions"],start,today),
    gaReport(token,property,["sessionCampaignName"],["sessions"],start,today),
    gaReport(token,property,["city"],["activeUsers","sessions"],start,today),
    realtime(token,property)
   ]);
   const t=totals.rows?.[0]?.metricValues||[];
   const total={sessions:Number(t[0]?.value||0),activeUsers:Number(t[1]?.value||0),pageviews:Number(t[2]?.value||0),eventCount:Number(t[3]?.value||0)};
   const goatTotal=Number(gt.total||0),goatEvents=Number(gt.total_events||0),goatViews=goatTotal-goatEvents;
   const pageRows=hits.hits||hits.stats||[];
   // GoatCounter marks events with event:true; event names are plain strings (not URL paths).
   const pageviews=pageRows.filter(x=>x.event!==true).map(x=>({path:x.path||x.name||"(sem página)",count:Number(x.count||0)}));
   const eventRows=pageRows.filter(x=>x.event===true).map(x=>({path:x.path||x.name||"(evento sem nome)",count:Number(x.count||0),event:true}));
   const result={
    generated_at:new Date().toISOString(),period:{start,end:today},
    goatcounter:{pageviews:goatViews,events:goatEvents,total:goatTotal,pages:pageviews,sources:(refs.stats||[]).map(x=>({name:x.name||x.id||"Desconhecido",count:Number(x.count||0)})),campaigns:(campaigns.stats||[]).map(x=>({name:x.name||x.id||"Sem campanha",count:Number(x.count||0)})),countries:(countries.stats||[]).map(x=>({name:x.name||x.id||"Desconhecido",count:Number(x.count||0)})),eventRows},
    ga4:{...total,daily:toRows(daily,["date"],["sessions","activeUsers","screenPageViews"]).map(x=>({date:x.date,sessions:x.sessions,activeUsers:x.activeUsers,pageviews:x.screenPageViews})),sources:toRows(sources,["name"],["sessions"]),campaigns:toRows(camps,["name"],["sessions"]),cities:toRows(cities,["name"],["users","sessions"]),realtime:live},
    reconciliation:{pageviews:{goatcounter:goatViews,ga4:total.pageviews,difference:total.pageviews-goatViews},events:{goatcounter:goatEvents,ga4:total.eventCount,difference:total.eventCount-goatEvents}}
   };
   return json(result,200,headers);
  } catch(e) {
   return json({error:"Falha ao obter dados. Verificar a configuração e os registos do Worker."},502,headers);
  }
 }
};

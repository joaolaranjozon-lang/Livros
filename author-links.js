(function(){
  if(window.__diamantinoInstagramTrackingInstalled) return;
  window.__diamantinoInstagramTrackingInstalled = true;

  function readInstagramAttribution(){
    try{
      var raw = sessionStorage.getItem("diamantino_campaign_attribution");
      if(!raw) return {source:"direct",campaign:"(not set)",medium:"(none)"};
      var data = JSON.parse(raw);
      if(!data.savedAt || Date.now() - data.savedAt > 30 * 60 * 1000){
        sessionStorage.removeItem("diamantino_campaign_attribution");
        return {source:"direct",campaign:"(not set)",medium:"(none)"};
      }
      return data;
    }catch(e){
      return {source:"direct",campaign:"(not set)",medium:"(none)"};
    }
  }

  function instagramCampaignSlug(value){
    return String(value || "livro").normalize("NFD")
      .replace(/[\u0300-\u036f]/g,"").toLowerCase()
      .replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"") || "livro";
  }

  var pending = window.__diamantinoInstagramPendingEvents =
    window.__diamantinoInstagramPendingEvents || [];

  function sendInstagramGoatCounterEvent(path,title){
    var item = {path:path,title:title,event:true};
    if(window.goatcounter && typeof window.goatcounter.count === "function"){
      window.goatcounter.count(item);
    }else{
      pending.push(item);
    }
  }

  function flushInstagramGoatCounterEvents(){
    if(!window.goatcounter || typeof window.goatcounter.count !== "function") return;
    while(pending.length){
      window.goatcounter.count(pending.shift());
    }
  }

  document.addEventListener("click",function(event){
    var target = event.target;
    if(target && target.nodeType === 3) target = target.parentElement;
    var link = target && target.closest ? target.closest("a[data-track-event]") : null;
    if(!link) return;

    var attribution = readInstagramAttribution();
    var source = attribution.source || "direct";
    var campaign = attribution.campaign || "(not set)";
    var medium = attribution.medium || "(none)";
    var title = link.getAttribute("data-track-title") || "Clique para visitar o perfil de Instagram";
    var path = "instagram-click-" + source + "-" + instagramCampaignSlug(campaign);

    sendInstagramGoatCounterEvent(path,title + " | Origem: " + source + " | Campanha: " + campaign);

    if(typeof window.gtag === "function"){
      var domain = "";
      try{ domain = new URL(link.href,window.location.href).hostname.replace(/^www\./,""); }catch(e){}
      window.gtag("event","click_instagram_profile",{
        link_url:link.href,
        link_domain:domain,
        outbound_destination:"instagram_profile",
        campaign_source:source,
        campaign_medium:medium,
        campaign_name:campaign,
        event_category:"outbound",
        event_label:title,
        transport_type:"beacon"
      });
    }
  },true);

  var goatScript = document.querySelector("script[data-goatcounter]");
  if(goatScript) goatScript.addEventListener("load",flushInstagramGoatCounterEvents);
  window.addEventListener("load",flushInstagramGoatCounterEvents);
  flushInstagramGoatCounterEvents();
})();

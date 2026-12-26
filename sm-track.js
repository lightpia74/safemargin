/* sm-track — SM 통합 운영보드 홈페이지 방문자 분석 수집기 (2026-12-07)
   · 하는 일: 페이지뷰·탭/카드/링크 클릭·상담 폼 제출을 익명으로 1건씩 보낸다.
   · 보내는 곳: 보드 프록시 /api/track (Vercel 엣지가 국가·도시만 덧붙여 Supabase에 적재).
   · 개인정보: 이름·연락처·IP를 읽지도 보내지도 않는다. localStorage의 익명 ID와
     탭 세션 ID, 페이지 경로·제목, 유입 referrer/utm, 기기 종류만 쓴다.
   · 페이지 동작을 막지 않는다: defer로 로드되고, 전송은 sendBeacon(실패해도 무시).
   · 봇·미리보기 배포·sm_notrack=1 은 보내지 않는다. */
(function () {
  "use strict";
  var ENDPOINT = "https://sm-central-control-board.vercel.app/api/track";
  var SITE = String(window.SM_TRACK_SITE || "").trim();
  if (!SITE) return;

  var LOG = (window.__smTrack = window.__smTrack || []);
  function mark(step, err) { try { LOG.push(step + (err ? ":" + (err.message || err) : "")); if (LOG.length > 30) LOG.shift(); } catch (e) {} }
  mark("boot");

  var ua = navigator.userAgent || "";
  if (navigator.webdriver) { mark("skip:webdriver"); return; }
  if (/bot|crawl|spider|slurp|headless|facebookexternalhit|kakaotalk-scrap|yeti|bingpreview|daumoa|lighthouse|pagespeed|gtmetrix|vercel-screenshot/i.test(ua)) { mark("skip:botua"); return; }
  if (/\.vercel\.app$/i.test(location.hostname)) { mark("skip:preview"); return; }
  if (/[?&]sm_notrack=1(?:&|$)/.test(location.search)) { mark("skip:notrack"); return; }

  function rnd() {
    try {
      var a = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(a);
      var s = "";
      for (var i = 0; i < a.length; i++) s += ("0" + a[i].toString(16)).slice(-2);
      return s;
    } catch (e) {
      return "x" + Math.random().toString(16).slice(2) + Date.now().toString(16);
    }
  }
  /* 저장소 접근은 통째로 try 안에서 한다. 쿠키·사이트 데이터를 막은 브라우저는
     window.localStorage 게터 자체가 throw 하므로, 게터를 인자로 넘기면 수집기가 통째로 멈춘다. */
  function store(kind, key, value) {
    try {
      var s = kind === "local" ? window.localStorage : window.sessionStorage;
      if (value === undefined) return s.getItem(key) || "";
      s.setItem(key, value);
      return value;
    } catch (e) {
      return value || "";
    }
  }
  var vid = store("local", "sm_vid");
  if (!vid) { vid = rnd(); store("local", "sm_vid", vid); }
  var sid = store("session", "sm_sid");
  var sidAt = Number(store("session", "sm_sid_at") || 0);
  if (!sid || !sidAt || Date.now() - sidAt > 30 * 60 * 1000) {
    sid = rnd();
    store("session", "sm_sid", sid);
  }
  store("session", "sm_sid_at", String(Date.now()));

  var device = /iPad|Tablet/i.test(ua) ? "tablet" : (/Mobile|Android|iPhone|iPod/i.test(ua) ? "mobile" : "desktop");
  var os = /Windows/i.test(ua) ? "Windows" : /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Mac OS X/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "";
  var browser = /Edg\//i.test(ua) ? "Edge" : /SamsungBrowser/i.test(ua) ? "Samsung Internet" : /KAKAOTALK/i.test(ua) ? "KakaoTalk" : /CriOS|Chrome\//i.test(ua) ? "Chrome" : /Firefox\//i.test(ua) ? "Firefox" : /Safari\//i.test(ua) ? "Safari" : "";

  function utm(name) {
    var m = new RegExp("[?&]" + name + "=([^&#]*)").exec(location.search);
    if (!m) return "";
    try { return decodeURIComponent(m[1]).slice(0, 80); } catch (e) { return ""; }
  }
  function refHost(url) {
    try { return new URL(url).hostname; } catch (e) { return ""; }
  }
  var ref = document.referrer || "";
  var refH = refHost(ref);

  var UTM = { utm_source: utm("utm_source"), utm_medium: utm("utm_medium"), utm_campaign: utm("utm_campaign") };

  function send(payload) {
    try {
      mark("send:" + (payload.event_type || "?"));
      payload.site = SITE;
      payload.session_id = sid;
      payload.visitor_id = vid;
      payload.device_type = device;
      payload.os = os;
      payload.browser = browser;
      payload.lang = String(navigator.language || "").slice(0, 20);
      payload.referrer = ref.slice(0, 500);
      payload.referrer_host = refH.slice(0, 120);
      if (UTM.utm_source) payload.utm_source = UTM.utm_source;
      if (UTM.utm_medium) payload.utm_medium = UTM.utm_medium;
      if (UTM.utm_campaign) payload.utm_campaign = UTM.utm_campaign;
      var text = JSON.stringify(payload);
      mark("payload:" + text.length);
      if (navigator.sendBeacon) {
        var bt = new Blob([text], { type: "text/plain;charset=UTF-8" });
        if (navigator.sendBeacon(ENDPOINT, bt)) { mark("beacon:ok"); return; }
        mark("beacon:false");
      }
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: text,
        keepalive: true,
        mode: "cors"
      }).then(function () { mark("fetch:ok"); }).catch(function (e) { mark("fetch:err", e); });
    } catch (e) { mark("send:throw", e); }
  }

  function pathNow() {
    return (location.pathname || "/") + (location.hash || "");
  }
  function clean(text, max) {
    return String(text || "").replace(/\s+/g, " ").trim().slice(0, max || 60);
  }

  var lastPv = "", lastPvAt = 0;
  function pageview(label) {
    var path = pathNow();
    var now = Date.now();
    if (path === lastPv && now - lastPvAt < 1500) return;
    lastPv = path;
    lastPvAt = now;
    send({
      event_type: "pageview",
      page_path: path.slice(0, 300),
      page_title: clean(document.title, 200),
      item_label: label || ""
    });
  }

  function cardLabel(el) {
    if (!el) return "";
    var h = el.querySelector(".title, .nm, .name, h2, h3, h4, strong, b");
    return clean(h ? h.textContent : el.textContent, 80);
  }

  document.addEventListener("click", function (ev) {
    try {
      var t = ev.target;
      if (!t || !t.closest) return;
      var tab = t.closest("[data-tab]");
      if (tab) {
        send({ event_type: "click", page_path: pathNow().slice(0, 300), page_title: clean(document.title, 200), item_label: clean(tab.textContent, 60), meta: { kind: "tab" } });
        return;
      }
      var card = t.closest("[data-track-item]");
      if (card) {
        send({ event_type: "click", page_path: pathNow().slice(0, 300), page_title: clean(document.title, 200), item_label: clean(card.getAttribute("data-track-item"), 80), meta: { kind: "card" } });
        return;
      }
      var a = t.closest("a[href]");
      if (a) {
        var href = a.getAttribute("href") || "";
        var external = /^https?:\/\//i.test(href) && refHost(href) !== location.hostname;
        var label = clean(a.getAttribute("aria-label") || a.textContent, 80);
        send({
          event_type: external ? "outbound" : "click",
          page_path: pathNow().slice(0, 300),
          page_title: clean(document.title, 200),
          item_label: label,
          meta: { kind: external ? "outbound" : "link", to: external ? (refHost(href) || "").slice(0, 120) : (href.split("?")[0] || "").slice(0, 160) }
        });
        return;
      }
      var box = t.closest(".card, .product, .solar-card, .assurance-card, .step, .price-row, .q, .quote-link, .hero-card, .partner-card, article");
      if (box) {
        var name = cardLabel(box);
        if (name) send({ event_type: "click", page_path: pathNow().slice(0, 300), page_title: clean(document.title, 200), item_label: name, meta: { kind: "card" } });
      }
    } catch (e) {}
  }, true);

  document.addEventListener("submit", function (ev) {
    try {
      var f = ev.target;
      if (!f) return;
      var label = clean((f.getAttribute && (f.getAttribute("data-track-item") || f.getAttribute("aria-label") || f.id)) || "상담·문의 폼", 60);
      send({ event_type: "inquiry", page_path: pathNow().slice(0, 300), page_title: clean(document.title, 200), item_label: label, meta: { kind: "form" } });
    } catch (e) {}
  }, true);

  function start() {
    mark("start");
    pageview();
    window.addEventListener("hashchange", function () { setTimeout(function () { pageview(); }, 60); });
  }
  /* DOMContentLoaded 에서 바로 보낸다. 큰 페이지의 load 를 기다리면 그 전에 이탈한 방문이 빠진다. */
  mark("ready:" + document.readyState);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(start, 0); });
  else setTimeout(start, 0);
})();

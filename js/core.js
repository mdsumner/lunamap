// lunamap - core.js (classic script; shares globals with the other js/ files, loaded in order)
// ---------------------------------------------------------------------------
// Basemaps: theLIST ArcGIS tile caches (Web Mercator, standard XYZ 256px)
// ---------------------------------------------------------------------------
var LIST = "https://services.thelist.tas.gov.au/arcgis/rest/services/Basemaps/";
var CC_BY = "CC BY 3.0 AU";
var CC_NC = "CC BY-NC-ND 3.0 AU";
var BASEMAPS = [
  { id: "topo",   name: "Topographic",              svc: "Topographic",          max: 18, lic: CC_BY },
  { id: "esmb",   name: "Emergency Services 1:50k", svc: "ESgisMapBookPUBLIC",   max: 15, lic: "" },
  { id: "tasmap", name: "TASMAP raster",            svc: "TasmapRaster",         max: 16, lic: CC_NC },
  { id: "t100k",  name: "TASMAP 1:100 000 sheets",  svc: "Tasmap100K",           max: 15, lic: CC_NC },
  { id: "t25k",   name: "TASMAP 1:25 000 sheets",   svc: "Tasmap25K",            max: 16, lic: CC_NC },
  { id: "t250k",  name: "TASMAP 1:250 000 sheets",  svc: "Tasmap250K",           max: 15, lic: CC_NC },
  { id: "ortho",  name: "Aerial photo",             svc: "Orthophoto",           max: 19, lic: CC_NC },
  { id: "hill",   name: "Hillshade",                svc: "Hillshade",            max: 18, lic: CC_BY },
  { id: "grey",   name: "Topographic (grey)",       svc: "TopographicGrayScale", max: 18, lic: CC_BY }
];

// ---------------------------------------------------------------------------
// Projections. GDA2020 is treated as equal to WGS84/GPS (sub-metre, fine for this).
// MGA94 uses the ICSM 7-parameter GDA2020->GDA94 transformation (agrees with
// PROJ to ~0.15 m; the full NTv2 distortion grid is not applied).
// ---------------------------------------------------------------------------
function mgaDefs(zone) {
  return {
    mga2020: "+proj=utm +zone=" + zone + " +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs",
    mga94:   "+proj=utm +zone=" + zone + " +south +ellps=GRS80 " +
             "+towgs84=-0.06155,0.01087,0.04019,0.0394924,0.0327221,0.0328979,0.009994 +units=m +no_defs"
  };
}
var DEG = "\u00b0";

function pad(n, w) { var s = String(n); while (s.length < w) s = "0" + s; return s; }

function fmtDMS(v, pos, neg) {
  var h = v < 0 ? neg : pos; v = Math.abs(v);
  var d = Math.floor(v), mf = (v - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  if (s >= 59.95) { s = 0; m += 1; } if (m >= 60) { m = 0; d += 1; }
  return d + DEG + " " + pad(m, 2) + "' " + (s < 10 ? "0" : "") + s.toFixed(1) + "\" " + h;
}
function fmtDDM(v, pos, neg) {
  var h = v < 0 ? neg : pos; v = Math.abs(v);
  var d = Math.floor(v), m = (v - d) * 60;
  if (m >= 59.9995) { m = 0; d += 1; }
  return d + DEG + " " + (m < 10 ? "0" : "") + m.toFixed(3) + "' " + h;
}

// The coordinate datum for everything shown and typed: grid refs, MGA rows, the MGA grid, snapping,
// and how unlabelled eastings/northings are read in Go to and imports. GDA2020 (current national
// datum, matches phone GPS to a few tenths of a metre) or GDA94 (older maps and records). They differ
// by about 1.5-1.8 m in Tasmania: no effect on 6- or 8-figure grid refs, but it matters at 1 m.
// Kept on this device. Map tiles are pictures and are not moved by this setting.
var DATUM = "2020";
try { DATUM = localStorage.getItem("lunamap-datum") === "94" ? "94" : "2020"; } catch (e) {}
function datumKey() { return DATUM === "94" ? "mga94" : "mga2020"; }
function datumName() { return DATUM === "94" ? "MGA94" : "MGA2020"; }
function datumDef(zone) { return mgaDefs(zone)[datumKey()]; }
function setDatum(d) {
  DATUM = d === "94" ? "94" : "2020";
  try { localStorage.setItem("lunamap-datum", DATUM); } catch (e) {}
  var b = document.getElementById("datum"); if (b) b.textContent = "Coordinates: GDA" + (DATUM === "94" ? "94" : "2020");
  PANEL_GROUPS[2][1] = ["Lon, Lat", "Lat, Lon", "Grid ref", datumName(), "Elevation", DATUM === "94" ? "MGA2020" : "MGA94", "DMS", "Deg min"];
  if (typeof buildGrid === "function") buildGrid();
  if (typeof updateSnap === "function" && typeof drawOn !== "undefined" && drawOn) updateSnap();
  if (pin) showCoords(pin.getLatLng());
}
function coords(lat, lon) {
  var zone = Math.floor((lon + 180) / 6) + 1;
  var d = mgaDefs(zone);
  var g20 = proj4("EPSG:4326", d.mga2020, [lon, lat]);
  var g94 = proj4("EPSG:4326", d.mga94, [lon, lat]);
  // 6-figure grid reference: 100 m digits of easting and northing, in the chosen datum
  var gm = DATUM === "94" ? g94 : g20;
  var gr = pad(Math.floor(gm[0] / 100) % 1000, 3) + " " + pad(Math.floor(gm[1] / 100) % 1000, 3);
  var r94 = { k: "MGA94 z" + zone, v: Math.round(g94[0]) + " E  " + Math.round(g94[1]) + " N" },
      r20 = { k: "MGA2020 z" + zone, v: Math.round(g20[0]) + " E  " + Math.round(g20[1]) + " N" };
  (DATUM === "94" ? r20 : r94).extra = true;
  return [
    { k: "Lon, Lat",   v: lon.toFixed(6) + ", " + lat.toFixed(6) },
    { k: "Lat, Lon",   v: lat.toFixed(6) + ", " + lon.toFixed(6) },
    DATUM === "94" ? r94 : r20,
    { k: "Grid ref",   v: gr },
    DATUM === "94" ? r20 : r94,
    { k: "DMS",        v: fmtDMS(lat, "N", "S") + "  " + fmtDMS(lon, "E", "W"), extra: true },
    { k: "Deg min",    v: fmtDDM(lat, "N", "S") + "  " + fmtDDM(lon, "E", "W"), extra: true }
  ];
}

// ---------------------------------------------------------------------------
// State in the URL hash: #z/lat/lon/layer[/pinlat/pinlon]
// ---------------------------------------------------------------------------
function readHash() {
  var p = location.hash.replace(/^#/, "").split("/");
  var o = {};
  if (p.length >= 3 && !isNaN(+p[0])) { o.z = +p[0]; o.lat = +p[1]; o.lon = +p[2]; }
  if (p[3]) { var t = p[3].split(","); o.layer = t[0]; o.grid = t.indexOf("g") > 0; o.noParcels = t.indexOf("np") > 0; o.water = t.indexOf("w") > 0; o.gates = t.indexOf("b") > 0; o.stations = t.indexOf("s") > 0; o.danger = t.indexOf("fd") > 0; o.warnings = t.indexOf("tw") > 0; o.history = t.indexOf("fh") > 0; o.flamm = t.indexOf("fl") > 0; o.roads = t.indexOf("rd") > 0; o.contours = t.indexOf("ct") > 0; o.toilets = t.indexOf("wc") > 0; o.lookouts = t.indexOf("lk") > 0; o.explore = t.indexOf("x") > 0; t.forEach(function (x, i) { var m = /^r(\d?)$/.exec(x); if (i > 0 && m) { o.route = true; o.routeLevel = m[1] ? +m[1] : 1; } }); }
  if (p.length >= 6) { o.pin = [+p[4], +p[5]]; }
  return o;
}

var st = readHash();
// Home view: 1.5 km either side of Fern Tree fire station (7 Summerleas Rd)
var HOME = { lat: -42.923231, lon: 147.260121, halfWidthM: 1500 };
function homeBounds() {
  var dLat = HOME.halfWidthM / 111320, dLon = HOME.halfWidthM / (111320 * Math.cos(HOME.lat * Math.PI / 180));
  return L.latLngBounds([HOME.lat - dLat, HOME.lon - dLon], [HOME.lat + dLat, HOME.lon + dLon]);
}
var map = L.map("map", { zoomControl: true, attributionControl: true, maxZoom: 19, minZoom: 2, zoomSnap: 0.25, worldCopyJump: true });
// fit the home area exactly (fractional zoom), then go back to whole zoom steps
if (st.z !== undefined) map.setView([st.lat, st.lon], st.z); else map.fitBounds(homeBounds());
map.options.zoomSnap = 1;
L.control.scale({ imperial: false, position: "bottomright" }).addTo(map);

// Worldwide basemaps from outside services (no offline saving), and services the user adds.
// A light world map sits under theLIST basemaps at small scales, so zooming out beyond
// Tasmania still shows where things are.
var EXTERNAL = [
  { id: "osm", name: "OpenStreetMap", url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", max: 19,
    attr: "&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a> contributors" },
  { id: "otm", name: "OpenTopoMap", url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", max: 17,
    attr: "&copy; OpenStreetMap contributors, SRTM; style &copy; <a href=\"https://opentopomap.org\">OpenTopoMap</a> (CC BY-SA)" },
  { id: "esri", name: "Esri World Imagery", url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", max: 19,
    attr: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" },
  { id: "s2", name: "Sentinel-2 cloudless 2016", url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg", max: 15,
    attr: "<a href=\"https://s2maps.eu\">Sentinel-2 cloudless</a> by EOX (contains modified Copernicus Sentinel data 2016)" }
];
var CUSTOM_KEY = "lunamap-custom-maps";
function loadCustomMaps() { try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]"); } catch (e) { return []; } }
function saveCustomMaps(a) { try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(a)); } catch (e) {} }
var customMaps = loadCustomMaps();

var layers = {}, current = null, basemapNames = {};
var sel = document.getElementById("layer");
var worldUnder = L.tileLayer(EXTERNAL[0].url, { maxZoom: 9, opacity: 0.7, attribution: EXTERNAL[0].attr, zIndex: 0 });
function group(label) { var g = document.createElement("optgroup"); g.label = label; sel.appendChild(g); return g; }
function addOption(g, id, name) { var o = document.createElement("option"); o.value = id; o.textContent = name; g.appendChild(o); basemapNames[id] = name; }
function customLayer(c) {
  if (c.type === "wms") return L.tileLayer.wms(c.url, { layers: c.layers, format: "image/png", transparent: false, maxZoom: 19, attribution: c.name });
  return L.tileLayer(c.url, { maxNativeZoom: c.max || 19, maxZoom: 19, attribution: c.name });
}
function buildBasemapMenu() {
  sel.innerHTML = "";
  var g1 = group("theLIST (Tasmania)");
  BASEMAPS.forEach(function (b) {
    if (!layers[b.id]) layers[b.id] = L.tileLayer(LIST + b.svc + "/MapServer/tile/{z}/{y}/{x}", {
      maxNativeZoom: b.max, maxZoom: 19,
      attribution: "&copy; State of Tasmania, <a href=\"https://www.thelist.tas.gov.au\">theLIST</a>" + (b.lic ? " (" + b.lic + ")" : "")
    });
    addOption(g1, b.id, b.name);
  });
  var g2 = group("Worldwide");
  EXTERNAL.forEach(function (b) {
    if (!layers[b.id]) layers[b.id] = b.make ? b.make() : L.tileLayer(b.url, { maxNativeZoom: b.max, maxZoom: 19, attribution: b.attr, subdomains: "abc" });
    addOption(g2, b.id, b.name);
  });
  var g3 = group("Your map services");
  customMaps.forEach(function (c, i) { layers["c" + i] = customLayer(c); addOption(g3, "c" + i, c.name); });
  addOption(g3, "__add", "+ Add a map service...");
  if (customMaps.length) addOption(g3, "__clear", "Remove your map services");
}
buildBasemapMenu();
function isListBase(id) { return BASEMAPS.some(function (b) { return b.id === id; }); }
function basemapName(id) { return basemapNames[id] || id; }
// URL of one 256 px tile of a basemap (used by the 3D drape); null if it cannot be built
function basemapTileUrl(id, z, x, y) {
  var b = BASEMAPS.filter(function (q) { return q.id === id; })[0];
  if (b) return LIST + b.svc + "/MapServer/tile/" + z + "/" + y + "/" + x;
  var e = EXTERNAL.filter(function (q) { return q.id === id; })[0] || (id.charAt(0) === "c" && customMaps[+id.slice(1)]);
  if (!e || e.type === "wms" || !e.url) return null;
  return e.url.replace("{s}", "abc".charAt((x + y) % 3)).replace("{z}", z).replace("{x}", x).replace("{y}", y);
}
function basemapMaxZoom(id) {
  var b = BASEMAPS.filter(function (q) { return q.id === id; })[0] || EXTERNAL.filter(function (q) { return q.id === id; })[0] ||
          (id.charAt(0) === "c" && customMaps[+id.slice(1)]);
  return (b && b.max) || 18;
}
function addMapService() {
  var url = prompt("Map service address. Accepted:\n- a tile URL with {z}, {x} and {y}\n- an ArcGIS MapServer URL (cached tiles)\n- a WMS URL (you will be asked for the layer name)");
  if (!url) return null;
  url = url.trim();
  var c = { name: "", url: url, type: "xyz" };
  if (/\{z\}/i.test(url)) c.url = url.replace(/\{Z\}/g, "{z}").replace(/\{X\}/g, "{x}").replace(/\{Y\}/g, "{y}");
  else if (/\/MapServer\/?$/i.test(url)) c.url = url.replace(/\/?$/, "") + "/tile/{z}/{y}/{x}";
  else if (/wms/i.test(url)) {
    c.type = "wms"; c.url = url.split("?")[0];
    c.layers = prompt("WMS layer name(s), comma separated:"); if (!c.layers) return null;
  } else { alert("That does not look like a tile, ArcGIS MapServer or WMS address."); return null; }
  var host = ""; try { host = new URL(c.url.replace(/\{[a-z]\}/g, "0")).hostname; } catch (e) {}
  c.name = prompt("Name for this map:", (c.layers ? c.layers + " - " : "") + host) || host || "My map";
  customMaps.push(c); saveCustomMaps(customMaps);
  return "c" + (customMaps.length - 1);
}
function setLayer(id) {
  if (id === "__add") { var nid = addMapService(); buildBasemapMenu(); id = nid || (current && current._lunaId) || "topo"; }
  if (id === "__clear") {
    if (confirm("Remove the map services you added on this device?")) { customMaps = []; saveCustomMaps(customMaps); }
    Object.keys(layers).forEach(function (k) { if (/^c\d+$/.test(k)) delete layers[k]; });
    buildBasemapMenu(); id = (current && layers[current._lunaId]) ? current._lunaId : "topo";
  }
  if (!layers[id]) id = "topo";
  if (current) map.removeLayer(current);
  current = layers[id].addTo(map); current._lunaId = id; sel.value = id;
  if (isListBase(id)) worldUnder.addTo(map); else map.removeLayer(worldUnder);
  if (typeof syncParcelOverlay === "function" && parcelTiles) syncParcelOverlay();
  writeHash();
}
sel.addEventListener("change", function () { setLayer(sel.value); });

var pin = null;
function writeHash() {
  var c = map.getCenter();
  var h = "#" + map.getZoom() + "/" + c.lat.toFixed(5) + "/" + c.lng.toFixed(5) + "/" +
    (sel.value || "topo") + (gridOn ? ",g" : "") + (parcelsOn ? "" : ",np") +
    (OVERLAYS && OVERLAYS.water && OVERLAYS.water.on ? ",w" : "") + (OVERLAYS && OVERLAYS.gates && OVERLAYS.gates.on ? ",b" : "") + (OVERLAYS && OVERLAYS.stations && OVERLAYS.stations.on ? ",s" : "") + (typeof hazardFlags === "function" ? hazardFlags() : "") + (typeof roadsFlag === "function" ? roadsFlag() : "") + (typeof contourFlag === "function" ? contourFlag() : "") + (typeof toiletFlag === "function" ? toiletFlag() : "") + (typeof lookoutFlag === "function" ? lookoutFlag() : "") + (typeof bookFlag === "function" ? bookFlag() : "") + (routeInfo && routeInfo.ok ? ",r" + routeInfo.level : "") + (document.body.classList.contains("explore") ? ",x" : "");
  if (pin) { var p = pin.getLatLng(); h += "/" + p.lat.toFixed(6) + "/" + p.lng.toFixed(6); }
  history.replaceState(null, "", h);
}
map.on("moveend", writeHash);

// ---------------------------------------------------------------------------
// Pin + coordinate panel
// ---------------------------------------------------------------------------
var panel = document.getElementById("panel"), rowsEl = document.getElementById("rows");
var lastRows = [], showMore = false;
var pinIcon = L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11],
  html: "<svg width='22' height='22' viewBox='0 0 22 22'><circle cx='11' cy='11' r='8' fill='none' " +
        "stroke='#c62828' stroke-width='3'/><circle cx='11' cy='11' r='2' fill='#c62828'/></svg>" });

function setPin(latlng) {
  if (!pin) pin = L.marker(latlng, { icon: pinIcon, draggable: true }).addTo(map)
    .on("drag", function () { showCoords(pin.getLatLng()); if (typeof moveWindArrow === "function") moveWindArrow(pin.getLatLng()); })
    .on("dragstart", function () { clearRoute(); })
    .on("dragend", function () { writeHash(); lookupParcel(pin.getLatLng()); lookupMapbook(pin.getLatLng());
      if (typeof lookupHazards === "function") lookupHazards(pin.getLatLng());
      if (typeof lookupExtras === "function") lookupExtras(pin.getLatLng());
      if (typeof pinMovedAB === "function") pinMovedAB();
      if (typeof lookupFoundLayers === "function") lookupFoundLayers(pin.getLatLng());
      if (typeof lookupToilet === "function") lookupToilet(pin.getLatLng());
      if (typeof lookupBurn === "function") lookupBurn(pin.getLatLng()); });
  else pin.setLatLng(latlng);
  clearRoute(); setFolded(false); parcelInfo = null; featureInfo = null; showCoords(latlng); writeHash();
  var lineSel = window.pinIsLine; window.pinIsLine = false;
  if (lineSel) { parcelSeq++; parcelHi.clearLayers(); }          // a road was tapped: no parcel
  else { lookupParcel(latlng); if (window.roadTapHi) window.roadTapHi.clearLayers(); }
  lookupMapbook(latlng);
  if (typeof lookupHazards === "function") lookupHazards(latlng);
  if (typeof lookupExtras === "function") lookupExtras(latlng);
  if (typeof pinMovedAB === "function") pinMovedAB();
  if (typeof lookupFoundLayers === "function") lookupFoundLayers(latlng);
  if (typeof lookupToilet === "function") lookupToilet(latlng);
  if (typeof lookupBurn === "function") lookupBurn(latlng);
}
// Pin panel: a short view (what most taps need) and a full view grouped by kind.
var PANEL_GROUPS = [
  ["", ["Feature", "Gate note", "Route", "Second way", "Nearest toilet"]],
  ["Property", ["Address", "Name", "Title", "PID", "Parcel", "Area"]],
  ["Location", ["Lon, Lat", "Lat, Lon", "Grid ref", "MGA2020", "Elevation", "MGA94", "DMS", "Deg min"]],
  ["Map references", ["Street atlas", "Map book"]],
  ["Fire", ["Fire danger", "Wind", "Wind next 12 h", "Wind observed", "Flammability", "Vegetation", "Fire history", "Nearest fire station", "Burn window"]]
];
var PANEL_SHORT = ["Feature", "Gate note", "Nearest toilet", "Address", "Route", "Second way", "Lon, Lat", "Grid ref", "Fire danger", "Wind", "Flammability", "Nearest fire station", "Burn window"];
function rowBase(k) { return String(k).replace(/ z\d+$/, ""); }
function panelLayout(rows) {          // -> [{head} | row] in display order for the current view
  var byKey = {}; rows.forEach(function (r) { (byKey[rowBase(r.k)] = byKey[rowBase(r.k)] || []).push(r); });
  var out = [], used = {};
  if (!showMore) {
    PANEL_SHORT.concat(window.extraShortKeys || []).forEach(function (k) { (byKey[k] || []).forEach(function (r) { out.push(r); }); });
    return out;
  }
  PANEL_GROUPS.forEach(function (g) {
    var rs = []; g[1].forEach(function (k) { (byKey[k] || []).forEach(function (r) { rs.push(r); used[k] = 1; }); });
    if (rs.length && g[0]) out.push({ head: g[0] });
    out = out.concat(rs);
  });
  var rest = rows.filter(function (r) { return !used[rowBase(r.k)]; });
  if (rest.length) out = out.concat([{ head: "Other" }], rest);
  return out;
}
function showCoords(ll) {
  var cr = coords(ll.lat, ll.lng);
  var all = featureRows().concat(parcelRows(), typeof hazardRows === "function" ? hazardRows() : [], typeof foundLayerRows === "function" ? foundLayerRows() : [], typeof toiletRows === "function" ? toiletRows() : [], typeof burnRows === "function" ? burnRows() : [], routeRows(), cr,
    mapbookRows(), typeof extraRows === "function" ? extraRows() : []);
  var layout = panelLayout(all);
  lastRows = layout.filter(function (r) { return !r.head; });
  rowsEl.innerHTML = "";
  layout.forEach(function (r) {
    var d = document.createElement("div");
    if (r.head) { d.className = "rhead"; d.textContent = r.head; rowsEl.appendChild(d); return; }
    d.className = "row";
    d.innerHTML = "<span class='k'></span><span class='v'></span><button>Copy</button>";
    d.querySelector(".k").textContent = r.k;
    var v = d.querySelector(".v");
    if (r.href) { var a = document.createElement("a"); a.href = r.href; a.target = "_blank"; a.rel = "noopener";
                  a.textContent = r.v; v.appendChild(a); } else v.textContent = r.v;
    d.querySelector("button").onclick = function () { copy(r.href ? r.v + " " + r.href : r.v); };
    rowsEl.appendChild(d);
  });
  var m = document.createElement("button"); m.id = "more";
  m.textContent = showMore ? "Less" : "More: all formats, map references, property and fire details";
  m.onclick = function () { showMore = !showMore; showCoords(ll); };
  rowsEl.appendChild(m);
  var sum = routeInfo && routeInfo.ok ? routeInfo.short :
            routeInfo ? "Route: " + routeInfo.msg :
            lastRows.length ? lastRows[0].k + ": " + lastRows[0].v : "";
  document.getElementById("summary").textContent = sum;
  panel.classList.toggle("routed", !!(routeInfo && routeInfo.ok));
  var gnb = document.getElementById("gatenote"); if (gnb) gnb.style.display = featureInfo && featureInfo.gate ? "" : "none";
  panel.style.display = "block";
  if (typeof placeLabels === "function") placeLabels();
}
function setFolded(f) {
  panel.classList.toggle("collapsed", f);
  document.getElementById("fold").textContent = f ? "Show" : "Hide";
  if (typeof placeLabels === "function") placeLabels();
}
document.getElementById("fold").onclick = function () { setFolded(!panel.classList.contains("collapsed")); };
var lastFeatureClick = 0;
map.on("click", function (e) {
  if (Date.now() - lastFeatureClick < 300 || (window.drawBusy && window.drawBusy())) return;
  if (window.mapPick && window.mapPick(e)) return;
  setPin(e.latlng);
});
document.getElementById("close").onclick = function () {
  panel.style.display = "none"; if (pin) { map.removeLayer(pin); pin = null; } if (typeof clearWindArrow === "function") clearWindArrow();
  clearRoute(); parcelInfo = null; parcelHi.clearLayers(); writeHash(); placeLabels();
};

function toast(msg) {
  var t = document.getElementById("toast"); t.textContent = msg; t.style.display = "block";
  t.style.top = (document.querySelector(".bar").getBoundingClientRect().bottom + 8) + "px";
  clearTimeout(toast._t); toast._t = setTimeout(function () { t.style.display = "none"; }, 2500);
}
function copy(text) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(function () { toast("Copied"); }, function () { fallback(); });
  } else fallback();
  function fallback() {
    var ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand("copy"); toast("Copied"); } catch (e) { toast("Copy failed"); }
    document.body.removeChild(ta);
  }
}
function allText() {
  return lastRows.map(function (r) { return r.k + ": " + r.v + (r.href ? " " + r.href : ""); }).join("\n") + "\n" + location.href;
}
document.getElementById("copyall").onclick = function () { copy(allText()); };
document.getElementById("share").onclick = function () {
  if (navigator.share) navigator.share({ title: "Location", text: allText(), url: location.href }).catch(function () {});
  else copy(allText());
};

// ---------------------------------------------------------------------------
// GPS
// ---------------------------------------------------------------------------
var me = null, meAcc = null, watchId = null, lastFix = null, follow = false;
var locBtn = document.getElementById("locate");
function onFix(p) {
  var ll = L.latLng(p.coords.latitude, p.coords.longitude); lastFix = ll;
  if (!me) {
    meAcc = L.circle(ll, { radius: p.coords.accuracy, color: "#1565c0", weight: 1, fillOpacity: 0.12 }).addTo(map);
    me = L.circleMarker(ll, { radius: 7, color: "#fff", weight: 2, fillColor: "#1565c0", fillOpacity: 1 }).addTo(map);
  } else { me.setLatLng(ll); meAcc.setLatLng(ll).setRadius(p.coords.accuracy); }
  if (follow) { map.setView(ll, Math.max(map.getZoom(), 15)); follow = false; }
  if (pendingPin) { pendingPin = false; setPin(ll); }
}
function onErr(e) { toast("Location unavailable: " + e.message); stopWatch(); }
function startWatch() {
  if (!navigator.geolocation) { toast("No geolocation in this browser"); return; }
  watchId = navigator.geolocation.watchPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 5000 });
  locBtn.classList.add("on");
}
function stopWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null; locBtn.classList.remove("on");
  if (me) { map.removeLayer(me); map.removeLayer(meAcc); me = meAcc = null; }
}
locBtn.onclick = function () {
  if (watchId === null) { follow = true; startWatch(); } else stopWatch();
};
var pendingPin = false;
document.getElementById("pinme").onclick = function () {
  if (lastFix && watchId !== null) { setPin(lastFix); map.setView(lastFix, Math.max(map.getZoom(), 15)); }
  else { pendingPin = true; follow = true; if (watchId === null) startWatch(); }
};

// ---------------------------------------------------------------------------
// Print: browser print / save as PDF of the current view
// ---------------------------------------------------------------------------
document.getElementById("print").onclick = function () {
  var bb = map.getBounds();
  document.getElementById("printhead").textContent =
    basemapName(sel.value) + "  |  grid " + datumName() + "  |  " + new Date().toLocaleString("en-AU") + "  |  view " +
    bb.getSouth().toFixed(4) + "," + bb.getWest().toFixed(4) + " to " +
    bb.getNorth().toFixed(4) + "," + bb.getEast().toFixed(4) + "  |  " + location.href;
  setTimeout(function () { window.print(); }, 50);
};

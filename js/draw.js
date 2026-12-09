// lunamap - draw.js (loaded on demand by the Draw button, or at start-up when
// there are saved drawings). Points, lines and polygons with an optional label,
// live length/area, kept on this device, export GeoJSON / KML / GPX, import
// GeoJSON / KML / GPX. Drawing and editing use Leaflet-Geoman (opt-in mode, so
// only drawn shapes are editable - never the map's own overlays).
// ---------------------------------------------------------------------------
var DRAW_KEY = "lunamap.drawings";
var DRAW_STYLE = { color: "#6a1b9a", weight: 3, opacity: 0.95, fillColor: "#8e24aa", fillOpacity: 0.15 };
var POINT_STYLE = { radius: 7, color: "#fff", weight: 2, fillColor: "#6a1b9a", fillOpacity: 1 };
var drawn = L.featureGroup().addTo(map);
var drawOn = false, drawSel = null;
var drawSheet = document.getElementById("drawsheet");

L.PM.setOptIn(true);
// the map was created before Geoman loaded, so attach its map handler by hand
if (!map.pm) map.pm = new L.PM.Map(map);
map.pm.setGlobalOptions({
  pathOptions: L.extend({ pmIgnore: false }, DRAW_STYLE),
  templineStyle: { color: "#6a1b9a" }, hintlineStyle: { color: "#6a1b9a", dashArray: "5,5" },
  snappable: true, snapDistance: 15
});
map.pm.addControls({
  position: "topleft", drawMarker: false, drawCircleMarker: true, drawPolyline: true, drawPolygon: true,
  drawRectangle: false, drawCircle: true, drawText: false, cutPolygon: false, rotateMode: false,
  editMode: true, dragMode: true, removalMode: true
});
map.pm.toggleControls();        // hidden until Draw is switched on

// ---- geometry helpers ----------------------------------------------------
function kindOf(layer) {
  if (layer instanceof L.Circle) return "circle";          // (L.Circle is a kind of L.CircleMarker, so first)
  if (layer instanceof L.CircleMarker) return "point";
  if (layer instanceof L.Polygon) return "polygon";
  return "line";
}
function ringAreaM2(ring) {      // spherical polygon area of a [lon, lat] ring
  var R = 6371008.8, r = Math.PI / 180, s = 0;
  for (var i = 0; i < ring.length; i++) {
    var a = ring[i], b = ring[(i + 1) % ring.length];
    s += (b[0] - a[0]) * r * (2 + Math.sin(a[1] * r) + Math.sin(b[1] * r));
  }
  return Math.abs(s * R * R / 2);
}
// measurements of drawn shapes keep the detail a small shape needs (fmtDist rounds to 10 m, for routes)
function fmtLen(m) { return m < 100 ? m.toFixed(1) + " m" : m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(m < 10000 ? 2 : 1) + " km"; }
function fmtArea(m2) {
  return m2 < 100 ? m2.toFixed(1) + " m2" : m2 < 10000 ? Math.round(m2) + " m2" : (m2 / 10000).toFixed(m2 < 1e6 ? 2 : 1) + " ha";
}
function llToC(ll) { return [+ll.lng.toFixed(8), +ll.lat.toFixed(8)]; }
// a circle as a ring of [lon, lat]: points at the radius on bearings 0, 5, ... 355 degrees
function circleRing(layer, n) {
  n = n || 72; var c = layer.getLatLng(), r = layer.getRadius(), R = 6371008.8, d = r / R, rad = Math.PI / 180;
  var la = c.lat * rad, lo = c.lng * rad, out = [];
  for (var i = 0; i < n; i++) {
    var b = 2 * Math.PI * i / n, la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    var lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    out.push([+(lo2 / rad).toFixed(7), +(la2 / rad).toFixed(7)]);
  }
  out.push(out[0].slice()); return out;
}
// GeoJSON of a drawn shape; a circle goes out as its polygon, with its centre and radius kept as
// properties so lunamap reads it back as a circle (other software just sees the polygon)
function shapeGeoJSON(l, prec) {
  var lab = (l.feature && l.feature.properties.label) || "", k = kindOf(l);
  if (k === "circle") {
    var c = l.getLatLng();
    return { type: "Feature", properties: { label: lab, kind: "circle", radius_m: +l.getRadius().toFixed(2),
      centre: [+c.lng.toFixed(prec), +c.lat.toFixed(prec)] }, geometry: { type: "Polygon", coordinates: [circleRing(l)] } };
  }
  var g = l.toGeoJSON(prec); g.properties = { label: lab, kind: k };
  if (isFootprint(l)) { var fp = l.feature.properties;
    L.extend(g.properties, { template: fp.template, centre: fp.centre, length_m: fp.length_m, width_m: fp.width_m, bearing: fp.bearing }); }
  return g;
}
function measure(layer) {
  var k = kindOf(layer);
  if (k === "circle") {
    var cc = layer.getLatLng(), rr = layer.getRadius(), cr = coords(cc.lat, cc.lng);
    return "Radius " + fmtLen(rr) + ", diameter " + fmtLen(2 * rr) + ", area " + fmtArea(Math.PI * rr * rr) +
      "; centre " + cc.lng.toFixed(6) + ", " + cc.lat.toFixed(6) + " (grid ref " + cr[3].v + ")";
  }
  if (k === "point") {
    var p = layer.getLatLng(), rows = coords(p.lat, p.lng);
    return p.lng.toFixed(6) + ", " + p.lat.toFixed(6) + "  (grid ref " + rows[3].v + ")";
  }
  if (k === "line") {
    var lines = layer.getLatLngs(); if (!Array.isArray(lines[0])) lines = [lines];
    var len = 0; lines.forEach(function (l) { len += lineLen(l.map(llToC)); });
    return "Length " + fmtLen(len);
  }
  var polys = layer.getLatLngs(); if (!Array.isArray(polys[0][0])) polys = [polys];
  var area = 0, perim = 0;
  polys.forEach(function (rings) {
    rings.forEach(function (ring, i) {
      var c = ring.map(llToC); area += (i === 0 ? 1 : -1) * ringAreaM2(c);
      if (i === 0) perim += lineLen(c.concat([c[0]]));
    });
  });
  var fit = "";
  if (polys.length === 1 && window.lunamapOutline && area < 1e6) {      // the smallest rectangle around it, any orientation
    var ring = polys[0][0].map(llToC), lat0 = ring[0][1] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110574;
    var r = window.lunamapOutline.minRect(ring.map(function (c) { return [c[0] * kx, c[1] * ky]; }));
    if (r) {
      var a = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), b = Math.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1]);
      fit = "; fits in " + fmtLen(Math.max(a, b)) + " x " + fmtLen(Math.min(a, b));
    }
  }
  return "Area " + fmtArea(area) + ", perimeter " + fmtLen(perim) + fit;
}

// ---- labels, styling, selection -------------------------------------------
function applyLabel(layer) {
  var lab = (layer.feature && layer.feature.properties.label) || "";
  layer.unbindTooltip();
  if (lab) layer.bindTooltip(lab, { permanent: true, className: "dlab",
    direction: kindOf(layer) === "point" ? "right" : "center", offset: kindOf(layer) === "point" ? [8, 0] : [0, 0] });
}
function adopt(layer, props) {
  layer.feature = layer.feature || { type: "Feature", properties: {} };
  layer.feature.properties = L.extend({ label: "" }, layer.feature.properties, props || {});
  layer.options.pmIgnore = false;
  L.PM.reInitLayer(layer);
  layer.on("click", function (e) {
    lastFeatureClick = Date.now();
    if (map.pm.globalRemovalModeEnabled() || map.pm.globalEditModeEnabled() || map.pm.globalDragModeEnabled()) return;
    if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
    selectDrawn(layer);
  });
  layer.on("pm:dragend", function () { if (isFootprint(layer)) fpRecentre(layer); });
  layer.on("pm:markerdragend pm:vertexadded pm:vertexremoved", function () {    // reshaped by hand: an ordinary polygon now
    if (isFootprint(layer)) { var pp = layer.feature.properties; ["template", "centre", "length_m", "width_m", "bearing"].forEach(function (k) { delete pp[k]; }); } });
  layer.on("pm:edit pm:dragend pm:markerdragend", function () {
    saveDrawings(); if (drawSel === layer) { clearProfile(); showDrawSheet(); } });
  applyLabel(layer);
  drawn.addLayer(layer);
  return layer;
}
// ---- elevation: profile along a line, height of a point -------------------------
var GEOTIFF_JS = "https://cdn.jsdelivr.net/npm/geotiff@3.0.5/dist-browser/geotiff.js";
var profCursor = L.circleMarker([0, 0], { radius: 6, color: "#fff", weight: 2, fillColor: "#e65100", fillOpacity: 1, interactive: false });
var profData = null, profSeq = 0;
var SLOPE_KEY = "lunamap-slope", slopeOn = false, slopeLine = L.layerGroup();
try { slopeOn = localStorage.getItem(SLOPE_KEY) === "1"; } catch (e) {}
document.getElementById("dslope").checked = slopeOn;
function clearProfile() {
  profSeq++; profData = null;
  document.getElementById("dprof").style.display = "none";
  if (map.hasLayer(profCursor)) map.removeLayer(profCursor);
  slopeLine.clearLayers(); map.removeLayer(slopeLine);
}
// opt-in slope detail: a slope strip under the profile, the line coloured by slope on the
// map, distance in each slope class, average grades, steepest spots, and slope at the cursor
function drawSlopeDetail() {
  var P = window.lunamapProfile, el = document.getElementById("dprofslope");
  slopeLine.clearLayers(); map.removeLayer(slopeLine);
  if (!profData) return;
  document.getElementById("dprofchart").innerHTML = P.profileSVG(profData.pts, profData.st, { slope: slopeOn });
  wireProfileCursor();
  if (!slopeOn) { el.innerHTML = ""; return; }
  var pts = profData.pts, ss = profData.ss, C = P.SLOPE_CLASSES, total = ss.dist.reduce(function (a, b) { return a + b; }, 0);
  // the drawn line, coloured by slope class
  var seg = null;
  for (var i = 0; i < pts.length; i++) {
    var c = pts[i].g === null ? -1 : P.slopeClass(pts[i].g);
    if (seg && seg.c === c) { seg.ll.push([pts[i].lat, pts[i].lon]); continue; }
    if (seg && seg.c >= 0) { seg.ll.push([pts[i].lat, pts[i].lon]); L.polyline(seg.ll, { color: C[seg.c][2], weight: 7, opacity: 0.9, interactive: false }).addTo(slopeLine); }
    seg = { c: c, ll: [[pts[i].lat, pts[i].lon]] };
  }
  if (seg && seg.c >= 0 && seg.ll.length > 1) L.polyline(seg.ll, { color: C[seg.c][2], weight: 7, opacity: 0.9, interactive: false }).addTo(slopeLine);
  slopeLine.addTo(map);
  var rows = C.map(function (k, j) {
    var d = ss.dist[j]; if (!d) return "";
    return "<tr><td><span style='display:inline-block;width:12px;height:12px;background:" + k[2] + ";vertical-align:middle'></span> " + k[1] +
      "</td><td style='text-align:right'>" + fmtDist(d) + "</td><td style='text-align:right'>" + Math.round(100 * d / (total || 1)) + "%</td></tr>";
  }).join("");
  function spot(p, word) {
    return p ? "<button type='button' class='slopego' data-d='" + p.d + "'>" + word + " " + P.fmtGrade(p.g) + " at " + fmtDist(p.d) + "</button>" : "";
  }
  el.innerHTML = "<table style='border-collapse:collapse;margin:4px 0'>" + rows + "</table>" +
    "<div>Average climbing " + (ss.upAvg === null ? "n/a" : P.fmtGrade(ss.upAvg)) + ", average descending " +
    (ss.dnAvg === null ? "n/a" : P.fmtGrade(-ss.dnAvg)) + " (in the drawn direction).</div>" +
    (ss.sustained ? "<div>Steepest 100 m: " + P.fmtGrade(ss.sustained.g, true) + ", " + fmtDist(ss.sustained.from) + " to " + fmtDist(ss.sustained.to) + " along.</div>" : "") +
    "<div class='acts'>" + spot(ss.maxUp, "Steepest up") + spot(ss.maxDn, "Steepest down") + "</div>" +
    "<div style='color:#666'>Slope is rise over horizontal distance, smoothed over about " + Math.round(Math.max(10, profData.spacing) * 2) +
    " m. % = 100 x rise / run; 1 in N = run / rise; 100% = 1 in 1 = 45 deg. See Help.</div>";
  [].forEach.call(el.querySelectorAll(".slopego"), function (b) { b.onclick = function () { profileCursorAt(+b.getAttribute("data-d"), true); }; });
}
document.getElementById("dslope").onchange = function (e) {
  slopeOn = e.target.checked;
  try { localStorage.setItem(SLOPE_KEY, slopeOn ? "1" : "0"); } catch (err) {}
  drawSlopeDetail();
  if (profData) document.getElementById("dprofread").textContent = "Touch the profile to find a spot on the line";
};
function loadProfileTools() {
  return loadScript(GEOTIFF_JS).then(function () { return loadScript("js/profile.js"); });
}
function lineLonLats(layer) {
  var ll = layer.getLatLngs(); if (Array.isArray(ll[0])) ll = [].concat.apply([], ll);
  return ll.map(function (p) { return [p.lng, p.lat]; });
}
function runProfile() {
  var layer = drawSel; if (!layer) return;
  var k = kindOf(layer), seq = ++profSeq, btn = document.getElementById("dprofile");
  btn.disabled = true; btn.textContent = "Reading elevation...";
  loadProfileTools().then(function () {
    var P = window.lunamapProfile;
    var ll = k === "point" ? [[layer.getLatLng().lng, layer.getLatLng().lat]] : lineLonLats(layer);
    var s = P.samplePoints(ll, 500);
    return P.sampleDEM(s.pts, s.spacing).then(function (info) {
      if (seq !== profSeq || drawSel !== layer) return;
      if (k === "point") {
        var z = s.pts[0].z;
        document.getElementById("dmeasure").textContent = measure(layer) + "  - elevation " + (z === null ? "n/a" : z.toFixed(1) + " m");
        toast(z === null ? "No elevation here (outside the DEM)" : "Elevation " + z.toFixed(1) + " m (AHD)");
        return;
      }
      var st = P.profileStats(s.pts);
      if (!st) { toast("No elevation along this line (outside the DEM)"); return; }
      profData = { pts: s.pts, layer: layer, st: st, spacing: s.spacing, ss: P.slopeStats(s.pts, s.spacing) };
      // one steepest figure everywhere: the smoothed grade used by the slope detail
      var ss = profData.ss; st.steep = Math.max(ss.maxUp ? ss.maxUp.g : 0, ss.maxDn ? -ss.maxDn.g : 0);
      document.getElementById("dprofstats").textContent =
        "Start " + (st.start === null ? "n/a" : Math.round(st.start) + " m") + ", end " + (st.end === null ? "n/a" : Math.round(st.end) + " m") +
        ". Lowest " + Math.round(st.min) + " m, highest " + Math.round(st.max) + " m. Climb +" + Math.round(st.up) +
        " m / -" + Math.round(st.down) + " m. Steepest " + Math.round(st.steep * 100) + "%. Samples every " +
        (s.spacing < 10 ? s.spacing.toFixed(1) + " m" : fmtDist(s.spacing)) + " (" + (info.cell < 2.5 ? "2 m" : Math.round(info.cell) + " m") + " cells).";
      document.getElementById("dprofcredit").textContent = P.credit;
      document.getElementById("dprofread").textContent = "Touch the profile to find a spot on the line";
      document.getElementById("dprof").style.display = "block";
      drawSlopeDetail();
    });
  }).catch(function (e) { toast("Elevation unavailable: " + e.message); })
    .then(function () { btn.disabled = false; btn.textContent = kindOf(layer) === "point" ? "Elevation" : "Profile"; });
}
// put the cursor (chart line + map dot + readout) at distance d along the line
function profileCursorAt(d, pan) {
  if (!profData) return;
  var vb = 600, L0 = 38, R0 = 8, pts = profData.pts, D = pts[pts.length - 1].d, best = pts[0];
  pts.forEach(function (p) { if (Math.abs(p.d - d) < Math.abs(best.d - d)) best = p; });
  var cur = document.getElementById("dprofcur"), xv = L0 + (vb - L0 - R0) * (D ? best.d / D : 0);
  if (cur) { cur.setAttribute("x1", xv); cur.setAttribute("x2", xv); cur.setAttribute("visibility", "visible"); }
  profCursor.setLatLng([best.lat, best.lon]); if (!map.hasLayer(profCursor)) profCursor.addTo(map);
  if (pan) map.panTo([best.lat, best.lon]);
  var txt = fmtDist(best.d) + " along: " + (best.z === null ? "no data" : best.z.toFixed(1) + " m");
  if (slopeOn && best.g !== null && best.g !== undefined)
    txt += ", slope " + window.lunamapProfile.fmtGrade(best.g, true) + (best.g > 0.005 ? " uphill" : best.g < -0.005 ? " downhill" : "");
  document.getElementById("dprofread").textContent = txt;
}
function wireProfileCursor() {
  var svg = document.getElementById("dprofsvg"); if (!svg || !profData) return;
  function at(ev) {
    var r = svg.getBoundingClientRect(), cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    var vb = 600, L0 = 38, R0 = 8, fx = (cx / r.width * vb - L0) / (vb - L0 - R0);
    var pts = profData.pts, D = pts[pts.length - 1].d;
    profileCursorAt(Math.max(0, Math.min(1, fx)) * D, false);
    if (ev.cancelable) ev.preventDefault();
  }
  ["mousemove", "touchstart", "touchmove", "click"].forEach(function (t) { svg.addEventListener(t, at, { passive: false }); });
}
document.getElementById("dprofile").onclick = runProfile;
document.getElementById("dprofcsv").onclick = function () {
  if (!profData) return;
  download(window.lunamapProfile.profileCSV(profData.pts), "csv", "text/csv");
};

function selectDrawn(layer) {
  if (layer !== drawSel) clearProfile();
  // a selected circle can be dragged to a new centre (other shapes: the Move tool on the left)
  var movable = function (l) { return l && l.pm && (kindOf(l) === "circle" || isFootprint(l)); };
  if (drawSel && drawSel !== layer && movable(drawSel) && drawn.hasLayer(drawSel)) drawSel.pm.disableLayerDrag();
  if (movable(layer)) layer.pm.enableLayerDrag();
  if (drawSel && drawSel !== layer && drawSel.setStyle) drawSel.setStyle(kindOf(drawSel) === "point" ? POINT_STYLE : DRAW_STYLE);
  drawSel = layer;
  if (layer && layer.setStyle) layer.setStyle(kindOf(layer) === "point" ? { color: "#ffeb3b", weight: 3 } : { color: "#ffb300" });
  if (!drawOn) setDraw(true); else showDrawSheet();
}

// ---- persistence ---------------------------------------------------------
function drawingsGeoJSON() {
  var feats = [];
  drawn.eachLayer(function (l) { feats.push(shapeGeoJSON(l, 7)); });
  return { type: "FeatureCollection", features: feats };
}
function saveDrawings() {
  try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawingsGeoJSON())); } catch (e) {}
  refreshDrawCount();
}
function addGeoJSON(gj) {
  var n = 0;
  (gj.features || (gj.type === "Feature" ? [gj] : [])).forEach(function (f) {
    if (!f || !f.geometry) return;
    var p = f.properties || {}, label = p.label || p.name || p.title || p.Name || "";
    var g = f.geometry, t = g.type, c = g.coordinates;
    var swap = function (pt) { return [pt[1], pt[0]]; };
    function add(layer) { adopt(layer, { label: String(label) }); n++; }
    if (p.template && FOOTPRINTS[p.template] && p.centre && +p.length_m > 0 && +p.width_m > 0) {     // a footprint (see shapeGeoJSON)
      var fprops = { template: p.template, centre: p.centre, length_m: +p.length_m, width_m: +p.width_m, bearing: +p.bearing || 0 };
      adopt(L.polygon(fpLatLngs(fprops), DRAW_STYLE), L.extend(fprops, { label: String(label) })); n++; return;
    }
    var rad = +(p.radius_m || p.radius || 0);
    if (rad > 0 && (p.kind === "circle" || t === "Point") && (p.centre || t === "Point"))     // a circle (see shapeGeoJSON)
      add(L.circle(swap(p.centre || c), L.extend({ radius: rad }, DRAW_STYLE)));
    else if (t === "Point") add(L.circleMarker(swap(c), POINT_STYLE));
    else if (t === "MultiPoint") c.forEach(function (pt) { add(L.circleMarker(swap(pt), POINT_STYLE)); });
    else if (t === "LineString") add(L.polyline(c.map(swap), DRAW_STYLE));
    else if (t === "MultiLineString") c.forEach(function (l) { add(L.polyline(l.map(swap), DRAW_STYLE)); });
    else if (t === "Polygon") add(L.polygon(c.map(function (r) { return r.map(swap); }), DRAW_STYLE));
    else if (t === "MultiPolygon") c.forEach(function (pg) { add(L.polygon(pg.map(function (r) { return r.map(swap); }), DRAW_STYLE)); });
    else if (t === "GeometryCollection") addGeoJSON({ features: g.geometries.map(function (gg) { return { geometry: gg, properties: p }; }) });
  });
  return n;
}
function loadDrawings() {
  var raw = null; try { raw = localStorage.getItem(DRAW_KEY); } catch (e) {}
  if (raw) { try { addGeoJSON(JSON.parse(raw)); } catch (e) {} }
  refreshDrawCount();
}

// ---- export ----------------------------------------------------------------
function xmlEsc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function kmlGeom(g) {
  var cs = function (a) { return a.map(function (p) { return p[0] + "," + p[1]; }).join(" "); };
  var ring = function (r, inner) {
    var t = inner ? "innerBoundaryIs" : "outerBoundaryIs";
    return "<" + t + "><LinearRing><coordinates>" + cs(r) + "</coordinates></LinearRing></" + t + ">";
  };
  if (g.type === "Point") return "<Point><coordinates>" + g.coordinates[0] + "," + g.coordinates[1] + "</coordinates></Point>";
  if (g.type === "LineString") return "<LineString><tessellate>1</tessellate><coordinates>" + cs(g.coordinates) + "</coordinates></LineString>";
  if (g.type === "Polygon") return "<Polygon>" + g.coordinates.map(function (r, j) { return ring(r, j > 0); }).join("") + "</Polygon>";
  if (/^Multi/.test(g.type)) return "<MultiGeometry>" + g.coordinates.map(function (part) {
    return kmlGeom({ type: g.type.replace("Multi", ""), coordinates: part }); }).join("") + "</MultiGeometry>";
  return "";
}
function toKML(gj) {
  var pm = gj.features.map(function (f, i) {
    var name = xmlEsc(f.properties.label || (f.properties.kind + " " + (i + 1)));
    return "<Placemark><name>" + name + "</name>" + kmlGeom(f.geometry) + "</Placemark>";
  }).join("\n");
  return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>lunamap drawings</name>\n' +
    pm + "\n</Document></kml>\n";
}
function toGPX(gj) {
  var w = [], t = [];
  var pt = function (tag, p) { return "<" + tag + ' lat="' + p[1] + '" lon="' + p[0] + '"/>'; };
  gj.features.forEach(function (f, i) {
    var name = xmlEsc(f.properties.label || (f.properties.kind + " " + (i + 1))), g = f.geometry;
    if (g.type === "Point") w.push('<wpt lat="' + g.coordinates[1] + '" lon="' + g.coordinates[0] + '"><name>' + name + "</name></wpt>");
    var lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates :
                g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map(function (p) { return p[0]; }) : [];
    if (lines.length) t.push("<trk><name>" + name + "</name>" + lines.map(function (l) {
      return "<trkseg>" + l.map(function (p) { return pt("trkpt", p); }).join("") + "</trkseg>"; }).join("") + "</trk>");
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="lunamap" xmlns="http://www.topografix.com/GPX/1/1">\n' +
    w.concat(t).join("\n") + "\n</gpx>\n";
}
function download(text, ext, mime) {
  var d = new Date(), stamp = d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2);
  var url = URL.createObjectURL(new Blob([text], { type: mime }));
  var a = document.createElement("a"); a.href = url; a.download = "lunamap-" + stamp + "." + ext;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
}
function exportAs(fmt) {
  var gj = drawingsGeoJSON();
  if (!gj.features.length) { toast("Nothing drawn yet"); return; }
  if (fmt === "geojson") download(JSON.stringify(gj, null, 1), "geojson", "application/geo+json");
  else if (fmt === "kml") download(toKML(gj), "kml", "application/vnd.google-earth.kml+xml");
  else download(toGPX(gj), "gpx", "application/gpx+xml");
}

// ---- import ----------------------------------------------------------------
// Coordinates from a .csv or .txt file. With a header row, columns named lon/long/longitude/x and
// lat/latitude/y, or easting/northing (MGA94, or MGA2020 if the header says 2020; zone column
// optional), plus an optional name/label column. Without a header, each line is read like Go to
// (lon lat, lat lon, MGA, grid reference, DMS). Then: separate points, or one line through them.
function coordsToGeoJSON(txt) {
  var lines = String(txt).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean), pts = [];
  if (!lines.length) throw new Error("the file is empty");
  var sep = lines[0].indexOf("\t") >= 0 ? "\t" : lines[0].indexOf(";") >= 0 && lines[0].indexOf(",") < 0 ? ";" : ",";
  var head = lines[0].split(sep).map(function (h) { return h.trim().toLowerCase().replace(/^"|"$/g, ""); });
  function col(re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; }
  var hasHeader = head.some(function (h) { return /[a-z]{2,}/.test(h) && !/^[nsew]$/.test(h); }) && !parseLocationSafe(lines[0]);
  if (hasHeader) {
    var ix = col(/^(lon|long|longitude|lng|x)$/), iy = col(/^(lat|latitude|y)$/), ie = col(/^(e|east|easting|mga_?e.*)$/), iN = col(/^(n|north|northing|mga_?n.*)$/),
        iz = col(/^(zone|mga_?zone)$/), il = col(/^(name|label|title|id|description|desc)$/), d2020 = /2020/.test(lines[0]) ? true : /94/.test(lines[0]) ? false : DATUM !== "94";
    if (!((ix >= 0 && iy >= 0) || (ie >= 0 && iN >= 0))) throw new Error("no lon/lat or easting/northing columns found");
    var c = map.getCenter(), zone0 = Math.floor((c.lng + 180) / 6) + 1;
    lines.slice(1).forEach(function (ln) {
      var f = ln.split(sep).map(function (v) { return v.trim().replace(/^"|"$/g, ""); }), lon, lat;
      if (ix >= 0 && iy >= 0) { lon = parseFloat(f[ix]); lat = parseFloat(f[iy]); }
      else { var z = iz >= 0 ? parseInt(f[iz], 10) || zone0 : zone0, g = proj4(d2020 ? mgaDefs(z).mga2020 : mgaDefs(z).mga94, "EPSG:4326", [parseFloat(f[ie]), parseFloat(f[iN])]); lon = g[0]; lat = g[1]; }
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) pts.push({ ll: [lon, lat], label: il >= 0 ? f[il] : "" });
    });
  } else lines.forEach(function (ln) { var r = parseLocationSafe(ln); if (r) pts.push({ ll: [r.latlng.lng, r.latlng.lat], label: "" }); });
  if (!pts.length) throw new Error("no coordinates could be read");
  var asLine = pts.length > 1 && confirm("Read " + pts.length + " coordinates. Join them into one line? (OK = a line, Cancel = separate points)");
  if (asLine) return { type: "FeatureCollection", features: [{ type: "Feature", properties: {},
    geometry: { type: "LineString", coordinates: pts.map(function (p) { return p.ll; }) } }] };
  return { type: "FeatureCollection", features: pts.map(function (p) {
    return { type: "Feature", properties: p.label ? { label: p.label } : {}, geometry: { type: "Point", coordinates: p.ll } }; }) };
}
function parseLocationSafe(s) { try { return parseLocation(s); } catch (e) { return null; } }
var TOGEOJSON = "https://cdn.jsdelivr.net/npm/@tmcw/togeojson@7.1.2/dist/togeojson.umd.js";
function importFile(file) {
  var name = file.name.toLowerCase();
  file.text().then(function (txt) {
    if (/\.(geo)?json$/.test(name)) return JSON.parse(txt);
    if (/\.(csv|txt)$/.test(name)) return coordsToGeoJSON(txt);
    var dom = new DOMParser().parseFromString(txt, "text/xml");
    return loadScript(TOGEOJSON).then(function () {
      if (/\.kml$/.test(name)) return toGeoJSON.kml(dom);
      if (/\.gpx$/.test(name)) return toGeoJSON.gpx(dom);
      throw new Error("use .geojson, .kml or .gpx");
    });
  }).then(function (gj) {
    var before = drawn.getLayers().length, n = addGeoJSON(gj);
    if (!n) { toast("No points, lines or polygons in that file"); return; }
    saveDrawings();
    var b = L.featureGroup(drawn.getLayers().slice(before)).getBounds();
    if (b.isValid()) map.fitBounds(b, { padding: [40, 40], maxZoom: 17 });
    toast("Imported " + n + (n === 1 ? " shape" : " shapes"));
  }).catch(function (e) { toast("Import failed: " + e.message); });
}

// ---- the sheet -------------------------------------------------------------
function refreshDrawCount() {
  var n = drawn.getLayers().length, el = document.getElementById("dcount");
  if (el) el.textContent = n ? n + (n === 1 ? " shape" : " shapes") + " saved on this device" : "Nothing drawn yet";
}
function showDrawSheet() {
  var sel = document.getElementById("dsel");
  if (drawSel && drawn.hasLayer(drawSel)) {
    sel.style.display = "block";
    var k = kindOf(drawSel);
    document.getElementById("dkind").textContent = k.charAt(0).toUpperCase() + k.slice(1);
    if (!profData || profData.layer !== drawSel) document.getElementById("dmeasure").textContent = measure(drawSel);
    var pb = document.getElementById("dprofile");
    pb.style.display = k === "polygon" || k === "circle" ? "none" : "block";
    document.getElementById("dradrow").style.display = k === "circle" ? "" : "none";
    var fpOn = isFootprint(drawSel); document.getElementById("dfprow").style.display = fpOn ? "" : "none";
    if (fpOn) { var fpp = drawSel.feature.properties, ft = FOOTPRINTS[fpp.template];
      document.getElementById("dkind").textContent = ft.name.replace(/ \(.*|, .*/, "");
      document.getElementById("dfpsized").style.display = ft.edit ? "" : "none";
      if (document.activeElement.id !== "dfpbear") document.getElementById("dfpbear").value = Math.round(fpp.bearing || 0);
      if (document.activeElement.id !== "dfpsl") document.getElementById("dfpsl").value = +fpp.length_m.toFixed(2);
      if (document.activeElement.id !== "dfpsw") document.getElementById("dfpsw").value = +fpp.width_m.toFixed(2); }
    var ri = document.getElementById("dradius");
    if (k === "circle" && document.activeElement !== ri) ri.value = +drawSel.getRadius().toFixed(1);
    if (!pb.disabled) pb.textContent = k === "point" ? "Elevation" : "Profile";
    var inp = document.getElementById("dlabel");
    if (document.activeElement !== inp) inp.value = drawSel.feature.properties.label || "";
  } else { sel.style.display = "none"; drawSel = null; }
  document.getElementById("dintro").style.display = drawSel ? "none" : "block";   // room for the profile
  refreshDrawCount();
  drawSheet.style.display = "block";
}
function setDraw(on) {
  drawOn = on;
  document.getElementById("draw").classList.toggle("on", on);
  document.body.classList.toggle("drawing", on);
  if (on !== map.pm.controlsVisible()) map.pm.toggleControls();
  if (on) showDrawSheet();
  else {
    map.pm.disableDraw(); map.pm.disableGlobalEditMode(); map.pm.disableGlobalDragMode(); map.pm.disableGlobalRemovalMode();
    if (drawSel && drawSel.setStyle) drawSel.setStyle(kindOf(drawSel) === "point" ? POINT_STYLE : DRAW_STYLE);
    if (drawSel && drawSel.pm && (kindOf(drawSel) === "circle" || isFootprint(drawSel))) drawSel.pm.disableLayerDrag();
    placeRadius = 0; placeFootprint = null; document.body.classList.remove("dplacing");
    drawSel = null; drawSheet.style.display = "none";
  }
}
window.drawBusy = function () { return drawOn; };
window.toggleDraw = function () { setDraw(!drawOn); updateSnap(); };

// ---- snapping ------------------------------------------------------------
// Geoman snaps to drawn shapes, and (opt-in mode) to any layer with snapIgnore: false.
// The chosen target is copied into snapGroup as faint, non-interactive geometry for
// the area in view, rebuilt as the map moves: MGA grid crossings (lines shown as a
// guide), theLIST roads and tracks, parcel boundaries, or the
// points shown by Water / Gates / Stations.
var snapGroup = L.layerGroup().addTo(map), snapMode = "drawn", snapSeq = 0, snapCanvas = L.canvas({ padding: 0.2 });
var SNAP_STYLE = {
  grid: { color: "#0d47a1", weight: 1, opacity: 0.35, dashArray: "2,4" },
  cross: { radius: 2, color: "#0d47a1", weight: 1, opacity: 0.6, fillOpacity: 0.6 },
  roads: { color: "#ff6f00", weight: 2, opacity: 0.45 },
  parcels: { color: "#424242", weight: 1, opacity: 0.6, fill: false },
  points: { radius: 6, color: "#ff6f00", weight: 2, fill: false, opacity: 0.8 }
};
function snapOpts(st) { return L.extend({ interactive: false, snapIgnore: false, bubblingMouseEvents: false }, st); }
function snapMsg(t) { var el = document.getElementById("dsnapmsg"); if (el) el.textContent = t || ""; }
function refreshActiveSnap() {
  var s = map.pm.Draw.getActiveShape && map.pm.Draw.getActiveShape();
  if (s && map.pm.Draw[s] && map.pm.Draw[s]._createSnapList) map.pm.Draw[s]._createSnapList();
}
function snapGrid(s) {
  var c = map.getCenter(), zone = Math.floor((c.lng + 180) / 6) + 1, def = datumDef(zone);
  var b = map.getBounds().pad(0.2), e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
  [[b.getWest(), b.getSouth()], [b.getEast(), b.getSouth()], [b.getEast(), b.getNorth()], [b.getWest(), b.getNorth()]].forEach(function (q) {
    var m = proj4("EPSG:4326", def, q); e0 = Math.min(e0, m[0]); e1 = Math.max(e1, m[0]); n0 = Math.min(n0, m[1]); n1 = Math.max(n1, m[1]);
  });
  e0 = Math.floor(e0 / s) * s; n0 = Math.floor(n0 / s) * s; e1 = Math.ceil(e1 / s) * s; n1 = Math.ceil(n1 / s) * s;
  var ne = Math.round((e1 - e0) / s) + 1, nn = Math.round((n1 - n0) / s) + 1;
  if (ne * nn > 5000) return "Too many " + (s >= 1000 ? s / 1000 + " km" : s + " m") + " grid lines here - zoom in to snap to this grid";
  function ll(E, N) { var g = proj4(def, "EPSG:4326", [E, N]); return [g[1], g[0]]; }
  var i, j, line;
  // lines are drawn for orientation only; the crossings are what vertices snap to
  var guide = L.extend({}, SNAP_STYLE.grid, { interactive: false, snapIgnore: true });
  for (i = 0; i < ne; i++) { line = []; for (j = 0; j < nn; j++) line.push(ll(e0 + i * s, n0 + j * s)); snapGroup.addLayer(L.polyline(line, guide)); }
  for (j = 0; j < nn; j++) { line = []; for (i = 0; i < ne; i++) line.push(ll(e0 + i * s, n0 + j * s)); snapGroup.addLayer(L.polyline(line, guide)); }
  var cross = snapOpts(L.extend({ renderer: snapCanvas }, SNAP_STYLE.cross));
  for (i = 0; i < ne; i++) for (j = 0; j < nn; j++) snapGroup.addLayer(L.circleMarker(ll(e0 + i * s, n0 + j * s), cross));
  // reach far enough that every spot is within range of a crossing (half the diagonal), within reason
  var px = map.latLngToContainerPoint(ll(e0, n0)).distanceTo(map.latLngToContainerPoint(ll(e0 + s, n0)));
  map.pm.setGlobalOptions({ snapDistance: Math.max(20, Math.min(60, Math.ceil(px * 0.72))) });
  return "Snapping to " + datumName() + " zone " + zone + " grid crossings every " + (s >= 1000 ? s / 1000 + " km" : s + " m");
}
function viewBox(pad) { var b = map.getBounds().pad(pad); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; }
function snapRoads(seq) {
  if (map.getZoom() < 13) return Promise.resolve("Zoom in further to snap to roads");
  var v = viewBox(0.2);
  return fetchSegments(8, v[0], v[1], v[2], v[3], 0).then(function (fs) {
    if (seq !== snapSeq) return;
    fs.forEach(function (f) { ((f.geometry && f.geometry.paths) || []).forEach(function (p) {
      snapGroup.addLayer(L.polyline(p.map(function (c) { return [c[1], c[0]]; }), snapOpts(SNAP_STYLE.roads))); }); });
    return "Snapping to " + fs.length + " road and track pieces in view";
  });
}
function snapParcels(seq) {
  if (map.getZoom() < 16) return Promise.resolve("Zoom in further (street level) to snap to parcel boundaries");
  var v = viewBox(0.1);
  var url = CAD + "/0/query?geometry=" + v.map(function (x) { return x.toFixed(6); }).join(",") +
    "&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects&outFields=OBJECTID" +
    "&returnGeometry=true&geometryPrecision=7&f=geojson";
  return fetch(url).then(function (r) { return r.json(); }).then(function (gj) {
    if (seq !== snapSeq) return;
    var n = 0;
    (gj.features || []).forEach(function (f) {
      var g = f.geometry; if (!g) return;
      var polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      polys.forEach(function (rings) { rings.forEach(function (r) {
        snapGroup.addLayer(L.polyline(r.map(function (c) { return [c[1], c[0]]; }), snapOpts(SNAP_STYLE.parcels))); n++; }); });
    });
    return "Snapping to " + (gj.features || []).length + " parcels in view";
  });
}
function snapPoints() {
  var n = 0;
  Object.keys(OVERLAYS).forEach(function (k) {
    var o = OVERLAYS[k]; if (!o.on) return;
    o.layers.forEach(function (w) { w.group.eachLayer(function (l) {
      if (l.getLatLng) { snapGroup.addLayer(L.circleMarker(l.getLatLng(), snapOpts(SNAP_STYLE.points))); n++; }
      else if (l.getLatLngs) { snapGroup.addLayer(L.polyline(l.getLatLngs(), snapOpts(SNAP_STYLE.grid))); n++; }
    }); });
  });
  return n ? "Snapping to " + n + " map points in view" : "Turn on Water, Gates or Stations (Layers) to snap to their points";
}
function updateSnap() {
  var seq = ++snapSeq;
  snapGroup.clearLayers(); snapMsg("");
  map.pm.setGlobalOptions({ snappable: snapMode !== "off", snapDistance: 20 });
  if (!drawOn || snapMode === "drawn" || snapMode === "off") { refreshActiveSnap(); return; }
  var r;
  if (snapMode === "gcustom") r = Promise.resolve(snapGrid(snapCustom));
  else if (snapMode.charAt(0) === "g") r = Promise.resolve(snapGrid(+snapMode.slice(1)));
  else if (snapMode === "roads") r = snapRoads(seq);
  else if (snapMode === "parcels") r = snapParcels(seq);
  else r = Promise.resolve(snapPoints());
  r.then(function (m) { if (seq === snapSeq) { snapMsg(m); refreshActiveSnap(); } })
   .catch(function (e) { if (seq === snapSeq) snapMsg("Snap layer unavailable: " + e.message); });
}
// a grid spacing of your own (metres), remembered on this device
var snapCustom = 25;
try { snapCustom = +localStorage.getItem("lunamap-snap-custom") || 25; } catch (e) {}
function customLabel() { var o = document.querySelector("#dsnap option[value=gcustom]"); if (o) o.textContent = "MGA grid, " + fmtSpacing(snapCustom) + " (your spacing)"; }
function fmtSpacing(s) { return s >= 1000 ? s / 1000 + " km" : s + " m"; }
function askCustom() {
  var v = prompt("Snap grid spacing in metres (e.g. 5, 25, 50, 250):", String(snapCustom));
  if (v === null) return false;
  var n = parseFloat(String(v).replace(/[^0-9.]/g, ""));
  if (!(n >= 0.5 && n <= 100000)) { toast("Spacing must be between 0.5 m and 100 km"); return false; }
  snapCustom = n; try { localStorage.setItem("lunamap-snap-custom", String(n)); } catch (e) {}
  customLabel(); return true;
}
customLabel();
document.getElementById("dsnap").addEventListener("change", function (e) {
  if (e.target.value === "gcustom" && !askCustom() && snapMode !== "gcustom") { e.target.value = snapMode; return; }
  snapMode = e.target.value; updateSnap();
  document.getElementById("dsnapset").style.display = snapMode === "gcustom" ? "" : "none";
});
document.getElementById("dsnapset").onclick = function () { if (askCustom()) updateSnap(); };
map.on("moveend", function () { if (drawOn && snapMode !== "drawn" && snapMode !== "off") updateSnap(); });

map.on("pm:create", function (e) {
  var layer = e.layer;
  if (layer instanceof L.Circle) layer.setStyle(DRAW_STYLE);
  else if (layer instanceof L.CircleMarker) { layer.setStyle(POINT_STYLE); layer.setRadius(POINT_STYLE.radius); }
  adopt(layer); saveDrawings(); selectDrawn(layer);
  var inp = document.getElementById("dlabel"); if (inp) inp.focus();
});
map.on("pm:remove", function (e) {
  if (drawn.hasLayer(e.layer)) drawn.removeLayer(e.layer);
  if (drawSel === e.layer) drawSel = null;
  saveDrawings(); showDrawSheet();
});
map.on("click", function (e) {
  if (!drawOn || map.pm.globalDrawModeEnabled() || Date.now() - lastFeatureClick <= 300) return;
  if (placeFootprint) {                           // a footprint: the tap is its centre
    var f = makeFootprint(placeFootprint.key, e.latlng, placeFootprint.L, placeFootprint.W);
    placeFootprint = null; document.getElementById("dfpplace").classList.remove("on"); document.body.classList.remove("dplacing");
    saveDrawings(); selectDrawn(f); return;
  }
  if (placeRadius) {                              // "Circle of N m": the tap is the centre
    var c = adopt(L.circle(e.latlng, L.extend({ radius: placeRadius }, DRAW_STYLE)));
    placeRadius = 0; document.getElementById("dplace").classList.remove("on"); document.body.classList.remove("dplacing");
    saveDrawings(); selectDrawn(c); return;
  }
  selectDrawn(null);
});

// ---- footprints: a stadium shape, or something of known size, for scale ---------------------
// A footprint is a polygon kept with its template, centre, size and bearing (long axis, degrees
// clockwise from north), so it can be moved, turned and resized. Editing its vertices makes it
// an ordinary polygon. Sizes of named grounds are playing-field sizes, which vary by source.
var FOOTPRINTS = {
  stadium:  { name: "Stadium shape", shape: "capsule", L: 200, W: 100, edit: true },
  oval:     { name: "Oval (ellipse)", shape: "ellipse", L: 160, W: 130, edit: true },
  rect:     { name: "Rectangle", shape: "rect", L: 100, W: 50, edit: true },
  track:    { name: "Athletics track, 400 m (8 lanes)", shape: "track", L: 176.91, W: 92.52 },
  mcg:      { name: "MCG (AFL field, 160 x 141 m)", shape: "ellipse", L: 160, W: 141 },
  bellerive:{ name: "Bellerive Oval (AFL field, about 160 x 124 m)", shape: "ellipse", L: 160, W: 124 },
  soccer:   { name: "Football pitch, 105 x 68 m", shape: "rect", L: 105, W: 68 },
  pool:     { name: "Olympic pool, 50 x 25 m", shape: "rect", L: 50, W: 25 },
  tennis:   { name: "Tennis court (doubles), 23.77 x 10.97 m", shape: "rect", L: 23.77, W: 10.97 },
  basket:   { name: "Basketball court, 28 x 15 m", shape: "rect", L: 28, W: 15 }
};
// rings in metres, long axis along y (north) before turning
function fpRingsM(shape, L, W) {
  function capsule(L, W, n) {                     // straight sides L - W apart, semicircle ends of radius W/2
    var r = W / 2, h = Math.max(0, L / 2 - r), out = [];
    for (var i = 0; i <= n; i++) { var a = Math.PI * i / n; out.push([r * Math.cos(a), h + r * Math.sin(a)]); }
    for (i = 0; i <= n; i++) { a = Math.PI + Math.PI * i / n; out.push([r * Math.cos(a), -h + r * Math.sin(a)]); }
    return out;
  }
  if (shape === "capsule") return [capsule(L, W, 24)];
  if (shape === "track") {                        // 84.39 m straights; inside line radius 36.5 m, 8 lanes of 1.22 m
    var inner = capsule(84.39 + 73, 73, 24).reverse();
    return [capsule(L, W, 24), inner];
  }
  if (shape === "ellipse") { var e = []; for (var i = 0; i < 72; i++) { var t = 2 * Math.PI * i / 72; e.push([W / 2 * Math.cos(t), L / 2 * Math.sin(t)]); } return [e]; }
  return [[[-W / 2, -L / 2], [W / 2, -L / 2], [W / 2, L / 2], [-W / 2, L / 2]]];
}
function fpLatLngs(p) {
  var b = (p.bearing || 0) * Math.PI / 180, R = 6371008.8, lat0 = p.centre[1] * Math.PI / 180;
  return fpRingsM(FOOTPRINTS[p.template].shape, p.length_m, p.width_m).map(function (ring) {
    return ring.map(function (q) {
      var x = q[0] * Math.cos(b) + q[1] * Math.sin(b), y = -q[0] * Math.sin(b) + q[1] * Math.cos(b);   // turn clockwise
      return L.latLng(p.centre[1] + y / R * 180 / Math.PI, p.centre[0] + x / (R * Math.cos(lat0)) * 180 / Math.PI);
    });
  });
}
function isFootprint(l) { return !!(l && l.feature && l.feature.properties.template && FOOTPRINTS[l.feature.properties.template]); }
function fpRedraw(l) { l.setLatLngs(fpLatLngs(l.feature.properties)); if (l.pm && l.pm.layerDragEnabled && l.pm.layerDragEnabled()) { l.pm.disableLayerDrag(); l.pm.enableLayerDrag(); } }
function makeFootprint(key, latlng, L_, W_) {
  var t = FOOTPRINTS[key];
  var props = { template: key, centre: [+latlng.lng.toFixed(7), +latlng.lat.toFixed(7)],
    length_m: +(L_ || t.L), width_m: +(W_ || t.W), bearing: 0, label: key === "stadium" || key === "oval" || key === "rect" ? "" : t.name.replace(/ \(.*| ,.*/, "").replace(/,.*/, "") };
  var layer = L.polygon(fpLatLngs(props), DRAW_STYLE);
  return adopt(layer, props);
}
// after a drag the centre moves with the shape (every footprint is symmetric, so the vertex mean is its centre)
function fpRecentre(l) {
  var ring = l.getLatLngs()[0], x = 0, y = 0;
  ring.forEach(function (q) { x += q.lng; y += q.lat; });
  l.feature.properties.centre = [+(x / ring.length).toFixed(7), +(y / ring.length).toFixed(7)];
}
var placeFootprint = null;
(function () {
  var sel = document.getElementById("dfpkind");
  sel.innerHTML = Object.keys(FOOTPRINTS).map(function (k) { return "<option value='" + k + "'>" + FOOTPRINTS[k].name + "</option>"; }).join("");
  try { var k0 = localStorage.getItem("lunamap-footprint"); if (k0 && FOOTPRINTS[k0]) sel.value = k0; } catch (e) {}
  function sync() { document.getElementById("dfpsize").style.display = FOOTPRINTS[sel.value].edit ? "" : "none";
    var t = FOOTPRINTS[sel.value]; document.getElementById("dfpl").value = t.L; document.getElementById("dfpw").value = t.W; }
  sel.onchange = function () { try { localStorage.setItem("lunamap-footprint", sel.value); } catch (e) {} sync(); };
  sync();
  document.getElementById("dfpplace").onclick = function () {
    var k = sel.value, t = FOOTPRINTS[k], Lm = t.L, Wm = t.W;
    if (t.edit) { Lm = readRadius(document.getElementById("dfpl").value); Wm = readRadius(document.getElementById("dfpw").value);
      if (!Lm || !Wm) { toast("Enter a length and width in metres"); return; }
      if (t.shape === "capsule" && Wm > Lm) { var sw = Lm; Lm = Wm; Wm = sw; } }
    map.pm.disableDraw(); placeRadius = 0; document.getElementById("dplace").classList.remove("on");
    placeFootprint = { key: k, L: Lm, W: Wm }; this.classList.add("on"); document.body.classList.add("dplacing");
    toast("Tap the map for the centre of the " + t.name.replace(/ \(.*/, "").toLowerCase());
  };
  function turn(d) { if (!isFootprint(drawSel)) return; var p = drawSel.feature.properties;
    p.bearing = ((((p.bearing || 0) + d) % 180) + 180) % 180; fpRedraw(drawSel); saveDrawings(); showDrawSheet(); }
  document.getElementById("dfpl15").onclick = function () { turn(-15); };
  document.getElementById("dfpr15").onclick = function () { turn(15); };
  document.getElementById("dfpbear").addEventListener("change", function () {
    if (!isFootprint(drawSel)) return; var v = parseFloat(this.value); if (isNaN(v)) return;
    drawSel.feature.properties.bearing = ((v % 180) + 180) % 180; fpRedraw(drawSel); saveDrawings(); showDrawSheet(); });
  ["dfpsl", "dfpsw"].forEach(function (id, i) {
    document.getElementById(id).addEventListener("change", function () {
      if (!isFootprint(drawSel)) return; var v = readRadius(this.value); if (!v) { toast("Enter a size in metres"); return; }
      drawSel.feature.properties[i ? "width_m" : "length_m"] = v; fpRedraw(drawSel); saveDrawings(); showDrawSheet(); });
  });
})();
// circles by radius: place a new one, or set the selected one's radius
var placeRadius = 0;
function readRadius(v) { var m = /^\s*([\d.]+)\s*(km|m)?\s*$/i.exec(String(v)); if (!m || !(+m[1] > 0)) return 0;
  return +m[1] * (m[2] && m[2].toLowerCase() === "km" ? 1000 : 1); }
document.getElementById("dplace").onclick = function () {
  var r = readRadius(document.getElementById("dradnew").value);
  if (!r) { toast("Enter a radius in metres (or e.g. 1.5 km)"); return; }
  map.pm.disableDraw(); placeFootprint = null; document.getElementById("dfpplace").classList.remove("on");
  placeRadius = r; this.classList.add("on"); document.body.classList.add("dplacing");
  try { localStorage.setItem("lunamap-circle-radius", document.getElementById("dradnew").value); } catch (er) {}
  toast("Tap the map for the centre of a " + fmtLen(r) + " radius circle");
};
try { var rr0 = localStorage.getItem("lunamap-circle-radius"); if (rr0) document.getElementById("dradnew").value = rr0; } catch (e) {}
document.getElementById("dradius").addEventListener("change", function () {
  if (!drawSel || kindOf(drawSel) !== "circle") return;
  var r = readRadius(this.value); if (!r) { toast("Enter a radius in metres (or e.g. 1.5 km)"); return; }
  drawSel.setRadius(r); saveDrawings(); showDrawSheet();
});

document.getElementById("dlabel").addEventListener("input", function () {
  if (!drawSel) return;
  drawSel.feature.properties.label = this.value; applyLabel(drawSel); saveDrawings();
});
document.getElementById("ddelete").onclick = function () {
  if (!drawSel) return; drawn.removeLayer(drawSel); drawSel = null; saveDrawings(); showDrawSheet();
};
document.getElementById("dclose").onclick = function () { setDraw(false); };
document.getElementById("dexp-geojson").onclick = function () { exportAs("geojson"); };

// ---- copy as code ----------------------------------------------------------------
// Drawings to the clipboard as R (terra or sf), Python (geopandas), WKT or GeoJSON, in lon/lat
// (EPSG:4326). Text is kept ASCII (other characters in labels become \u escapes, valid in R,
// Python and JSON strings). The chosen format is remembered on this device.
var COPY_KEY = "lunamap-copy-format";
try { var cf = localStorage.getItem(COPY_KEY); if (cf) document.getElementById("dcopyfmt").value = cf; } catch (e) {}
document.getElementById("dcopyfmt").onchange = function (e) { try { localStorage.setItem(COPY_KEY, e.target.value); } catch (er) {} };
function asciiStr(s) {           // a double-quoted string literal, ASCII only
  return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f-\uffff]/g,
    function (c) { return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4); }) + '"';
}
function num(v) { return String(+v.toFixed(7)); }
function wktOf(g) {
  function pt(c) { return num(c[0]) + " " + num(c[1]); }
  function ring(r) { return "(" + r.map(pt).join(", ") + ")"; }
  switch (g.type) {
    case "Point": return "POINT (" + pt(g.coordinates) + ")";
    case "LineString": return "LINESTRING " + ring(g.coordinates);
    case "Polygon": return "POLYGON (" + g.coordinates.map(ring).join(", ") + ")";
    case "MultiLineString": return "MULTILINESTRING (" + g.coordinates.map(ring).join(", ") + ")";
    case "MultiPolygon": return "MULTIPOLYGON (" + g.coordinates.map(function (p) { return "(" + p.map(ring).join(", ") + ")"; }).join(", ") + ")";
  }
  return "GEOMETRYCOLLECTION EMPTY";
}
function copyDrawings(layers) {
  if (!layers.length) { toast("Nothing drawn yet"); return; }
  var feats = layers.map(function (l) { var g = shapeGeoJSON(l, 7); return { label: g.properties.label, kind: g.properties.kind, geom: g.geometry }; });
  var fmt = document.getElementById("dcopyfmt").value, wkts = feats.map(function (f) { return asciiStr(wktOf(f.geom)); });
  var labels = "c(" + feats.map(function (f) { return asciiStr(f.label); }).join(", ") + ")";
  var kinds = "c(" + feats.map(function (f) { return asciiStr(f.kind); }).join(", ") + ")";
  var text, n = feats.length;
  var mixed = feats.some(function (f) { return f.kind !== feats[0].kind; });
  if (fmt === "terra") text = n === 1 && !feats[0].label ? "terra::vect(" + wkts[0] + ", crs = \"EPSG:4326\")\n" :
    // a SpatVector holds one geometry type, so mixed drawings become a list by kind
    (mixed ? "x <- " : "terra::vect(") + "data.frame(label = " + labels + ", kind = " + kinds + ",\n  wkt = c(" + wkts.join(",\n    ") + "))" +
    (mixed ? "\nv <- lapply(split(x, x$kind), terra::vect, geom = \"wkt\", crs = \"EPSG:4326\")\n" : ",\n  geom = \"wkt\", crs = \"EPSG:4326\")\n");
  else if (fmt === "sf") text = n === 1 && !feats[0].label ? "sf::st_as_sfc(" + wkts[0] + ", crs = 4326)\n" :
    "sf::st_as_sf(data.frame(label = " + labels + ", kind = " + kinds + ",\n  wkt = c(" + wkts.join(",\n    ") + ")),\n  wkt = \"wkt\", crs = 4326)\n";
  else if (fmt === "py") text = "import geopandas as gpd\nfrom shapely import wkt\ngdf = gpd.GeoDataFrame({\"label\": [" +
    feats.map(function (f) { return asciiStr(f.label); }).join(", ") + "], \"kind\": [" + feats.map(function (f) { return asciiStr(f.kind); }).join(", ") +
    "]},\n  geometry=[wkt.loads(s) for s in [" + wkts.join(",\n    ") + "]], crs=\"EPSG:4326\")\n";
  else if (fmt === "wkt") text = feats.map(function (f) { return wktOf(f.geom); }).join("\n") + "\n";
  else text = JSON.stringify({ type: "FeatureCollection", features: feats.map(function (f) {
    return { type: "Feature", properties: { label: f.label, kind: f.kind }, geometry: f.geom }; }) }).replace(/[\u007f-\uffff]/g,
    function (c) { return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4); }) + "\n";
  copy(text);
  toast("Copied " + n + (n === 1 ? " shape" : " shapes") + " as " + document.getElementById("dcopyfmt").selectedOptions[0].textContent);
}
document.getElementById("dcopyone").onclick = function () { if (drawSel) copyDrawings([drawSel]); };
document.getElementById("dcopyall").onclick = function () { copyDrawings(drawn.getLayers()); };
window.lunamapCopy = { wktOf: wktOf, asciiStr: asciiStr };
document.getElementById("dexp-kml").onclick = function () { exportAs("kml"); };
document.getElementById("dexp-gpx").onclick = function () { exportAs("gpx"); };
document.getElementById("dimport").onclick = function () { document.getElementById("dfile").click(); };
document.getElementById("dfile").addEventListener("change", function () {
  if (this.files && this.files[0]) importFile(this.files[0]); this.value = "";
});
document.getElementById("dclear").onclick = function () {
  if (!drawn.getLayers().length || !confirm("Delete all drawn shapes on this device?")) return;
  drawn.clearLayers(); drawSel = null; saveDrawings(); showDrawSheet();
};

// ---- sketch in a link ------------------------------------------------------
// The drawings travel in the link as ?s=<code>, with the map view in the hash
// as usual. Code: version "1", "z" (deflate) or "r" (raw), then base64url of
//   per shape: kind (0 point, 1 line, 2 polygon outer ring, 3 circle: centre, then radius in dm), vertex count,
//   vertices as zigzag varint deltas at 1e-5 degrees (about 1 m),
//   label as UTF-8 bytes with a length prefix.
function sketchBytes(gj) {
  var out = [], last = [0, 0];
  function uv(n) { while (n > 127) { out.push((n & 127) | 128); n = Math.floor(n / 128); } out.push(n); }
  function sv(n) { uv(n < 0 ? -2 * n - 1 : 2 * n); }
  function pts(a) { uv(a.length); a.forEach(function (p) {
    var x = Math.round(p[0] * 1e5), y = Math.round(p[1] * 1e5); sv(x - last[0]); sv(y - last[1]); last = [x, y]; }); }
  gj.features.forEach(function (f) {
    var g = f.geometry, lab = new TextEncoder().encode(f.properties.label || "");
    if (f.properties.kind === "circle" && f.properties.centre) { out.push(3); pts([f.properties.centre]); uv(Math.round(f.properties.radius_m * 10)); }
    else if (g.type === "Point") { out.push(0); pts([g.coordinates]); }
    else if (g.type === "LineString") { out.push(1); pts(g.coordinates); }
    else if (g.type === "Polygon") { out.push(2); pts(g.coordinates[0].slice(0, -1)); }
    else return;
    uv(lab.length); for (var i = 0; i < lab.length; i++) out.push(lab[i]);
  });
  return new Uint8Array(out);
}
function sketchFeatures(bytes) {
  var i = 0, last = [0, 0], feats = [];
  function uv() { var n = 0, m = 1, b; do { b = bytes[i++]; if (b === undefined) throw new Error("sketch link is cut short");
    n += (b & 127) * m; m *= 128; } while (b & 128); return n; }
  function sv() { var n = uv(); return n % 2 ? -(n + 1) / 2 : n / 2; }
  function pts() { var n = uv(), a = []; for (var k = 0; k < n; k++) { last = [last[0] + sv(), last[1] + sv()];
    a.push([last[0] / 1e5, last[1] / 1e5]); } return a; }
  while (i < bytes.length) {
    var kind = bytes[i++], c = pts(), rdm = kind === 3 ? uv() : 0, ll = uv(), label = new TextDecoder().decode(bytes.slice(i, i + ll)); i += ll;
    if (kind === 3) { feats.push({ type: "Feature", properties: { label: label, kind: "circle", radius_m: rdm / 10, centre: c[0] },
      geometry: { type: "Point", coordinates: c[0] } }); continue; }
    var geom = kind === 0 ? { type: "Point", coordinates: c[0] } : kind === 1 ? { type: "LineString", coordinates: c } :
               { type: "Polygon", coordinates: [c.concat([c[0]])] };
    feats.push({ type: "Feature", properties: { label: label }, geometry: geom });
  }
  return { type: "FeatureCollection", features: feats };
}
function b64url(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function unb64url(t) { var s = atob(t.replace(/-/g, "+").replace(/_/g, "/")), b = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
function streamBytes(bytes, stream) {
  return new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
}
function encodeSketch(gj) {
  var raw = sketchBytes(gj);
  if (!window.CompressionStream) return Promise.resolve("1r" + b64url(raw));
  return streamBytes(raw, new CompressionStream("deflate-raw")).then(function (z) {
    return z.length < raw.length ? "1z" + b64url(z) : "1r" + b64url(raw);
  });
}
function decodeSketch(code) {
  var v = code.slice(0, 2), bytes = unb64url(code.slice(2));
  if (v === "1r") return Promise.resolve(sketchFeatures(bytes));
  if (v !== "1z") return Promise.reject(new Error("unknown sketch format"));
  if (!window.DecompressionStream) return Promise.reject(new Error("this browser cannot open compressed sketches"));
  return streamBytes(bytes, new DecompressionStream("deflate-raw")).then(sketchFeatures);
}
function shareSketch() {
  var gj = drawingsGeoJSON();
  if (!gj.features.length) { toast("Nothing drawn yet"); return; }
  encodeSketch(gj).then(function (code) {
    var url = location.origin + location.pathname + "?s=" + code + location.hash;
    if (url.length > 8000) { toast("Sketch too big for a link (" + url.length + " characters) - export a file instead"); return; }
    var text = "Map sketch (" + gj.features.length + (gj.features.length === 1 ? " shape)" : " shapes)");
    if (navigator.share) navigator.share({ title: "Map sketch", text: text, url: url }).catch(function () {});
    else copy(url);
  }).catch(function (e) { toast("Could not make the link: " + e.message); });
}
window.receiveSketch = function (code) {
  return decodeSketch(code).then(function (gj) {
    var n = addGeoJSON(gj); saveDrawings();
    toast(n ? "Sketch received: " + n + (n === 1 ? " shape" : " shapes") + " added to your drawings" : "The sketch was empty");
    return n;
  });
};
document.getElementById("dshare").onclick = shareSketch;

loadDrawings();

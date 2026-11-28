// lunamap - book.js: Book pages (Tools > Book pages).
//   The street atlas (SA) and the map book (MB) drawn over the map as their printed pages:
//   page frames with page numbers, the 500 m squares, and the column letters and row numbers
//   in the margin of the page you are on. Page through like a book: previous / next, type a page
//   number, tap a page number on the map, or the arrow keys on a keyboard. Links keep the page
//   (",bkSA188" in the address).
//   The page tables (data/mapref.json, from theLIST SearchService layers 5, 6 and 1, GDA94 / MGA 55)
//   are kept on the phone, so street atlas and map book references at the pin, and Go to "SA-188-C4",
//   also work without signal; theLIST is asked only if the table cannot be read.
//   Street atlas: pages placed by hand, squares on the 500 m MGA lattice, 6 x 7 (A-F, 1-7) with a
//   75 m margin; pages with a suffix (N S E W T) carry squares of their parent page number.
//   Map book: 12 x 18 km pages on a fixed lattice, 24 x 36 squares (A-X, 1-36), no margin.
// ---------------------------------------------------------------------------
(function () {
  var DATA = "data/mapref.json", data = null, loading = null;
  var MGA94 = mgaDefs(55).mga94;
  var COL = { SA: "#1565c0", MB: "#6d4c41" };
  var on = false, book = "SA", cur = { SA: null, MB: null }, bar = null;
  var renderer = L.canvas({ padding: 0.3 });
  var frames = L.layerGroup(), grid = L.layerGroup(), labels = L.layerGroup(), margin = L.layerGroup();

  function ll(x, y) { var p = proj4(MGA94, "WGS84", [x, y]); return L.latLng(p[1], p[0]); }
  function xy(latlng) { return proj4("WGS84", MGA94, [latlng.lng, latlng.lat]); }

  // ---- the tables ---------------------------------------------------------------------------
  function load() {
    if (data) return Promise.resolve(data);
    if (!loading) loading = fetch(DATA).then(function (r) { if (!r.ok) throw new Error("book pages " + r.status); return r.json(); })
      .then(function (j) {
        function pg(b) { return function (a) {
          var p = { book: b, ref: a[0], xmin: a[1], ymin: a[2], xmax: a[3], ymax: a[4] };
          var m = /^(SA|MB)0*(\d+)([A-Z]?)$/.exec(p.ref); p.num = +m[2]; p.suffix = m[3];
          p.corners = [ll(p.xmin, p.ymax), ll(p.xmax, p.ymax), ll(p.xmax, p.ymin), ll(p.xmin, p.ymin)];
          p.bounds = L.latLngBounds(p.corners);
          return p; }; }
        var order = function (a, b) { return a.num - b.num || (a.suffix < b.suffix ? -1 : a.suffix > b.suffix ? 1 : 0); };
        data = { SA: j.sa.pages.map(pg("SA")).sort(order), MB: j.mb.pages.map(pg("MB")).sort(order), sq: j.sa.squares };
        return data;
      }).catch(function (e) { loading = null; throw e; });
    return loading;
  }
  // squares on a page: [label, xmin, ymin, xmax, ymax]
  function squares(p) {
    if (p.book === "MB") {
      var out = [];
      for (var r = 1; r <= 36; r++) for (var c = 0; c < 24; c++)
        out.push([String.fromCharCode(65 + c) + r, p.xmin + c * 500, p.ymax - r * 500, p.xmin + (c + 1) * 500, p.ymax - (r - 1) * 500]);
      return out;
    }
    return (data.sq[String(p.num)] || []).filter(function (s) {
      var cx = (s[1] + s[3]) / 2, cy = (s[2] + s[4]) / 2;
      return cx > p.xmin && cx < p.xmax && cy > p.ymin && cy < p.ymax;
    });
  }
  function inside(p, x, y) { return x >= p.xmin && x <= p.xmax && y >= p.ymin && y <= p.ymax; }

  // street atlas and map book squares at a point, from the tables (MAPREF form, e.g. "SA188D4", "MB356F1")
  function refsAt(latlng) {
    var e = xy(latlng), x = e[0], y = e[1], res = { SA: null, MB: null };
    data.SA.some(function (p) {
      if (!inside(p, x, y)) return false;          // suffix pages hold squares of their parent number
      var s = (data.sq[String(p.num)] || []).filter(function (q) { return x >= q[1] && x < q[3] && y > q[2] && y <= q[4]; })[0];
      if (s) res.SA = "SA" + pad(p.num, 3) + s[0];
      return !!s;
    });
    data.MB.some(function (p) {
      if (!inside(p, x, y)) return false;
      var c = Math.min(23, Math.floor((x - p.xmin) / 500)), r = Math.min(35, Math.floor((p.ymax - y) / 500));
      res.MB = "MB" + pad(p.num, 3) + String.fromCharCode(65 + c) + (r + 1);
      return true;
    });
    return res;
  }
  window.maprefAt = function (latlng) { return load().then(function () { return refsAt(latlng); }); };

  // pin panel rows and Go to: from the tables first, theLIST if they cannot be read
  var serverLookup = lookupMapbook, serverFind = findMapbook;
  lookupMapbook = function (latlng) {
    var seq = ++refSeq;
    load().then(function () {
      if (seq !== refSeq || !pin) return;
      var r = refsAt(latlng);
      refInfo = { SA: r.SA ? fmtMapref(r.SA) : "(outside street atlas)", MB: r.MB ? fmtMapref(r.MB) : "(outside map book)" };
      showCoords(pin.getLatLng());
    }).catch(function () { if (seq === refSeq) serverLookup(latlng); });
  };
  findMapbook = function (mb) {
    return load().then(function () {
      var feat = function (ref, corners) {
        return { type: "Feature", properties: { MAPREF: ref }, geometry: { type: "Polygon",
          coordinates: [corners.concat([corners[0]]).map(function (c) { return [c.lng, c.lat]; })] } };
      };
      if (mb.page) {
        var p = data[mb.book].filter(function (q) { return mb.refs.indexOf(q.ref) >= 0; })[0];
        return p ? feat(p.ref, p.corners) : null;
      }
      var m = /^(SA|MB)0*(\d+)([A-Z])(\d+)$/.exec(mb.refs[0]); if (!m) return null;
      var page = data[mb.book].filter(function (q) { return q.num === +m[2] && !q.suffix; })[0]; if (!page) return null;
      var s = squares(page).filter(function (q) { return q[0] === m[3] + m[4]; })[0]; if (!s) return null;
      return feat(mb.book + pad(page.num, 3) + s[0], [ll(s[1], s[4]), ll(s[3], s[4]), ll(s[3], s[2]), ll(s[1], s[2])]);
    }).catch(function () { return serverFind(mb); });
  };

  // ---- drawing -----------------------------------------------------------------------------------
  function label(text, latlng, cls, click) {
    var m = L.marker(latlng, { icon: L.divIcon({ className: "bklab " + cls, html: "<span>" + text + "</span>", iconSize: null }),
      interactive: !!click, keyboard: false });
    if (click) m.on("click", function (e) { L.DomEvent.stopPropagation(e); click(); });
    return m;
  }
  function draw() {
    frames.clearLayers(); grid.clearLayers(); labels.clearLayers(); margin.clearLayers();
    if (!on || !data) return;
    var z = map.getZoom(), view = map.getBounds().pad(0.2), col = COL[book], cp = cur[book];
    var showGrid = book === "SA" ? z >= 13 : z >= 12, pageLabels = book === "SA" ? z >= 10 : z >= 7;
    data[book].forEach(function (p) {
      if (!view.intersects(p.bounds)) return;
      var isCur = cp && p.ref === cp.ref;
      frames.addLayer(L.polygon(p.corners, { renderer: renderer, interactive: false, color: col,
        weight: isCur ? 3 : 1.5, opacity: isCur ? 1 : 0.8, fill: isCur, fillOpacity: 0.04 }));
      // a neighbour's page number would sit on this page's margin labels: leave it off
      var crowd = showGrid && !isCur && cp && cp.bounds.pad(0.12).contains(p.corners[0]);
      if (pageLabels && !crowd) labels.addLayer(label(fmtMapref(p.ref).replace(/^SA-/, "SA "), showGrid ? p.corners[0] : p.bounds.getCenter(),
        (showGrid ? "bkcorner " : "bkpage ") + book.toLowerCase() + (isCur ? " cur" : ""), function () { goPage(p, true); }));
      if (!showGrid) return;
      var st = { renderer: renderer, interactive: false, color: col, weight: 0.8, opacity: 0.55 };
      if (p.book === "MB") {                       // regular: one line per column and row boundary
        for (var c = 1; c < 24; c++) grid.addLayer(L.polyline([ll(p.xmin + c * 500, p.ymax), ll(p.xmin + c * 500, p.ymin)], st));
        for (var r = 1; r < 36; r++) grid.addLayer(L.polyline([ll(p.xmin, p.ymax - r * 500), ll(p.xmax, p.ymax - r * 500)], st));
        return;
      }
      squares(p).forEach(function (s) {
        grid.addLayer(L.polygon([ll(s[1], s[4]), ll(s[3], s[4]), ll(s[3], s[2]), ll(s[1], s[2])], L.extend({ fill: false }, st)));
      });
    });
    if (cp && showGrid && view.intersects(cp.bounds)) drawMargin(cp, z);
  }
  // column letters along the top and bottom, row numbers down both sides, as on the printed page
  function drawMargin(p, z) {
    var sq = squares(p); if (!sq.length) return;
    var gx0 = Math.min.apply(null, sq.map(function (s) { return s[1]; })), gx1 = Math.max.apply(null, sq.map(function (s) { return s[3]; }));
    var gy0 = Math.min.apply(null, sq.map(function (s) { return s[2]; })), gy1 = Math.max.apply(null, sq.map(function (s) { return s[4]; }));
    // the street atlas prints them in its 75 m margin; the map book has none, so just outside the frame
    // (when the margin is too thin on screen to hold them, the street atlas ones go outside too)
    var px = map.latLngToContainerPoint(ll(gx0 + 500, gy1)).x - map.latLngToContainerPoint(ll(gx0, gy1)).x;
    var inMargin = p.book === "SA" && px * 75 / 500 >= 15, off = 9 * 500 / px;   // 9 px outside the frame
    var ty = inMargin ? (p.ymax + gy1) / 2 : p.ymax + off, by = inMargin ? (p.ymin + gy0) / 2 : p.ymin - off;
    var lx = inMargin ? (p.xmin + gx0) / 2 : p.xmin - off, rx = inMargin ? (p.xmax + gx1) / 2 : p.xmax + off;
    // thin the labels when squares are small on screen (every 2nd, or 4th)
    var every = px >= 20 ? 1 : px >= 10 ? 2 : 4;
    var cols = {}, rows = {};
    sq.forEach(function (s) { var c = s[0].charAt(0), r = s[0].slice(1); cols[c] = (s[1] + s[3]) / 2; rows[r] = (s[2] + s[4]) / 2; });
    var cls = "bkm " + p.book.toLowerCase();
    Object.keys(cols).forEach(function (c) { if ((c.charCodeAt(0) - 65) % every) return;
      margin.addLayer(label(c, ll(cols[c], ty), cls)); margin.addLayer(label(c, ll(cols[c], by), cls)); });
    Object.keys(rows).forEach(function (r) { if ((+r - 1) % every) return;
      margin.addLayer(label(r, ll(lx, rows[r]), cls)); margin.addLayer(label(r, ll(rx, rows[r]), cls)); });
  }

  // ---- paging -------------------------------------------------------------------------------------
  function goPage(p, fit) {
    if (!p) return;
    cur[book] = p; syncBar();
    if (fit) {                                     // room for the margin labels, and below the bars
      var top = bar ? bar.getBoundingClientRect().bottom : 0;
      map.fitBounds(p.bounds, { paddingTopLeft: [30, top + 30], paddingBottomRight: [30, 30], maxZoom: 17 });
    }
    draw(); writeHash();
  }
  function step(d) {
    var list = data[book], i = cur[book] ? list.indexOf(cur[book]) : -1;
    if (i < 0) { goPage(pageAt(map.getCenter()) || list[0], true); return; }
    goPage(list[Math.max(0, Math.min(list.length - 1, i + d))], true);
  }
  function pageAt(latlng) {
    var e = xy(latlng);
    return data[book].filter(function (p) { return !p.suffix && inside(p, e[0], e[1]); })[0] ||
           data[book].filter(function (p) { return inside(p, e[0], e[1]); })[0] || null;
  }
  function findPage(text) {
    var t = String(text).toUpperCase().replace(/[\s\-]/g, "").replace(/^(SA|MB)/, "");
    var m = /^0*(\d{1,3})([A-Z]?)$/.exec(t); if (!m) return null;
    return data[book].filter(function (p) { return p.num === +m[1] && p.suffix === m[2]; })[0] || null;
  }

  // ---- the bar ------------------------------------------------------------------------------------
  function syncBar() {
    if (!bar) return;
    [].forEach.call(bar.querySelectorAll(".seg button"), function (b) { b.classList.toggle("on", b.getAttribute("data-b") === book); });
    var p = cur[book], list = data ? data[book] : [];
    bar.querySelector("#bkpage").value = p ? p.ref.replace(/^(SA|MB)0*/, "") : "";
    bar.querySelector("#bkof").textContent = data ? (p ? (list.indexOf(p) + 1) + " of " + list.length : list.length + " pages") : "";
    var top = document.querySelector(".bar").getBoundingClientRect().bottom;
    bar.style.top = (top + 6) + "px";
  }
  function makeBar() {
    bar = document.createElement("div"); bar.id = "bkbar";
    bar.innerHTML = "<span class='seg'><button type='button' data-b='SA' title='Street atlas'>SA</button>" +
      "<button type='button' data-b='MB' title='Map book'>MB</button></span>" +
      "<button type='button' id='bkprev' aria-label='Previous page'>&lt;</button>" +
      "<input id='bkpage' inputmode='text' enterkeyhint='go' aria-label='Page' autocomplete='off'>" +
      "<button type='button' id='bknext' aria-label='Next page'>&gt;</button>" +
      "<span id='bkof'></span><button type='button' id='bkclose' aria-label='Close book pages'>x</button>";
    document.body.appendChild(bar); L.DomEvent.disableClickPropagation(bar); L.DomEvent.disableScrollPropagation(bar);
    bar.querySelector(".seg").onclick = function (e) { var b = e.target.getAttribute("data-b"); if (b) setBook(b); };
    bar.querySelector("#bkprev").onclick = function () { step(-1); };
    bar.querySelector("#bknext").onclick = function () { step(1); };
    bar.querySelector("#bkclose").onclick = function () { setOn(false); };
    var inp = bar.querySelector("#bkpage");
    inp.onkeydown = function (e) {
      if (e.key !== "Enter") return;
      var p = findPage(inp.value);
      if (p) { goPage(p, true); inp.blur(); } else toast("No " + (book === "SA" ? "street atlas" : "map book") + " page " + inp.value);
    };
  }
  function setBook(b) {
    book = b; try { localStorage.setItem("lunamap-book", b); } catch (e) {}
    if (!cur[book]) cur[book] = pageAt(map.getCenter());
    syncBar(); draw(); writeHash();
  }
  function setOn(v, page) {
    on = v; var btn = document.getElementById("bookpages"); if (btn) btn.classList.toggle("on", on);
    if (!on) { if (bar) bar.style.display = "none"; [frames, grid, labels, margin].forEach(function (g) { map.removeLayer(g); }); writeHash(); return; }
    if (!bar) makeBar();
    bar.style.display = "flex"; syncBar();
    [frames, grid, labels, margin].forEach(function (g) { g.addTo(map); });
    load().then(function () {
      if (page) { var p = data[page.slice(0, 2)].filter(function (q) { return q.ref === page; })[0]; if (p) { book = p.book; cur[book] = p; } }
      if (!cur[book]) cur[book] = pageAt(map.getCenter());
      syncBar(); draw(); writeHash();
    }).catch(function (e) { toast("Book pages unavailable: " + e.message); setOn(false); });
  }
  window.bookFlag = function () { return on ? ",bk" + (cur[book] ? cur[book].ref : book) : ""; };
  map.on("moveend zoomend", function () { if (on) draw(); });
  window.addEventListener("resize", function () { if (on) syncBar(); });
  document.addEventListener("keydown", function (e) {
    if (!on || /input|textarea|select/i.test((e.target && e.target.tagName) || "")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { step(1); e.preventDefault(); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { step(-1); e.preventDefault(); }
  });
  document.getElementById("bookpages").onclick = function () { setMenu(null); setOn(!on); };
  try { var b0 = localStorage.getItem("lunamap-book"); if (b0 === "MB") book = "MB"; } catch (e) {}
  // ",bkSA188" (a page) or ",bkMB" (a book) in the link
  var hm = /[\/,]bk(SA|MB)(\d{3}[A-Z]?)?(?=[,\/]|$)/.exec(location.hash);
  if (hm) { book = hm[1]; setOn(true, hm[2] ? hm[1] + hm[2] : null); }
  window.lunamapBook = { load: load, refsAt: function (l) { return refsAt(l); }, squares: function (p) { return squares(p); },   // for testing
    page: function () { return cur[book]; }, step: step, setBook: setBook, setOn: setOn };
})();

// Interactive architecture map. Content lives in content.js; this file only renders it.
(function () {
  "use strict";

  const ARCH = window.ARCH;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const DEFAULT_W = 200;
  const DEFAULT_H = 64;
  const CANVAS_W = 1200;

  const KIND_LABELS = {
    ui: "Frontend",
    server: "Server / HTTP",
    core: "Real-time core",
    storage: "Storage",
    plugin: "Plugins",
    external: "External / caller",
    tooling: "Tooling",
  };

  const $ = (id) => document.getElementById(id);
  const svg = $("diagram");
  const panel = $("panel");

  const state = { view: "overview", node: null, edge: null, tour: null, step: 0, toursOpen: false };
  let linkMode = localStorage.getItem("arch-link-mode") || "github";

  // ---------------------------------------------------------------- helpers

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (key === "html") node.innerHTML = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value);
    }
    for (const child of children || []) if (child) node.append(child);
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    return node;
  }

  function kindColor(kind) {
    return `var(--k-${kind || "external"})`;
  }

  function nodeBox(node) {
    return { x: node.x, y: node.y, w: node.w || DEFAULT_W, h: node.h || DEFAULT_H };
  }

  function findNode(viewId, nodeId) {
    const view = ARCH.views[viewId];
    return view && view.nodes.find((n) => n.id === nodeId);
  }

  function sourceHref(path) {
    if (linkMode === "local") return ARCH.repo.local + path;
    return ARCH.repo.github + path.split("/").map(encodeURIComponent).join("/");
  }

  function ancestors(viewId) {
    const chain = [];
    let current = ARCH.views[viewId];
    let id = viewId;
    while (current) {
      chain.unshift(id);
      id = current.parent;
      current = id ? ARCH.views[id] : null;
    }
    return chain;
  }

  // The parent node that drills into `viewId`, used to describe a view in its parent's terms.
  function drillOrigin(viewId) {
    const parentId = ARCH.views[viewId].parent;
    if (!parentId) return null;
    return ARCH.views[parentId].nodes.find((n) => n.drill === viewId) || null;
  }

  // ---------------------------------------------------------------- routing

  function writeHash() {
    const params = new URLSearchParams();
    params.set("view", state.view);
    if (state.node) params.set("node", state.node);
    if (state.edge !== null) params.set("edge", String(state.edge));
    if (state.tour) {
      params.set("tour", state.tour);
      params.set("step", String(state.step));
    }
    const hash = "#" + params.toString();
    if (location.hash !== hash) history.pushState(null, "", hash);
  }

  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    const view = params.get("view");
    state.view = view && ARCH.views[view] ? view : "overview";
    state.node = params.get("node");
    if (state.node && !findNode(state.view, state.node)) state.node = null;
    const edge = params.get("edge");
    state.edge = edge !== null && ARCH.views[state.view].edges[Number(edge)] ? Number(edge) : null;
    const tour = params.get("tour");
    state.tour = tour && ARCH.tours.some((t) => t.id === tour) ? tour : null;
    state.step = Number(params.get("step") || 0);
    const tourStep = currentTourStep();
    if (state.tour && !tourStep) state.step = 0;
    if (tourStep && !params.get("node")) {
      state.view = tourStep.view;
      state.node = tourStep.node;
    }
    state.toursOpen = false;
  }

  function go(patch) {
    Object.assign(state, patch);
    writeHash();
    render();
  }

  function openView(viewId, nodeId) {
    go({ view: viewId, node: nodeId || null, edge: null, toursOpen: false });
  }

  // ---------------------------------------------------------------- diagram

  let renderedView = null;

  function renderDiagram() {
    const view = ARCH.views[state.view];
    if (renderedView === state.view) return updateHighlights();
    renderedView = state.view;
    svg.replaceChildren();

    let maxY = 0;
    for (const n of view.nodes) {
      const b = nodeBox(n);
      maxY = Math.max(maxY, b.y + b.h);
    }
    for (const g of view.groups || []) maxY = Math.max(maxY, g.y + g.h);
    const height = maxY + 30;
    svg.setAttribute("viewBox", `0 0 ${CANVAS_W} ${height}`);

    const defs = svgEl("defs");
    for (const [id, cls] of [["arrow", ""], ["arrow-hi", "hi"]]) {
      const marker = svgEl("marker", {
        id, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse", class: cls,
      });
      marker.append(svgEl("path", { d: "M0,0 L10,5 L0,10 z" }));
      defs.append(marker);
    }
    svg.append(defs);

    for (const g of view.groups || []) {
      const group = svgEl("g", { class: "group" });
      group.append(svgEl("rect", { x: g.x, y: g.y, width: g.w, height: g.h }));
      const label = svgEl("text", { x: g.x + 14, y: g.y + 22 });
      label.textContent = g.label;
      group.append(label);
      svg.append(group);
    }

    const edgeLayer = svgEl("g", { class: "edges" });
    const labelLayer = svgEl("g", { class: "edge-labels" });
    const nodeLayer = svgEl("g", { class: "nodes" });
    svg.append(edgeLayer, nodeLayer, labelLayer);

    view.edges.forEach((edge, index) => {
      const from = view.nodes.find((n) => n.id === edge.from);
      const to = view.nodes.find((n) => n.id === edge.to);
      if (!from || !to) return;
      const geo = edgeGeometry(nodeBox(from), nodeBox(to), edge.curve || 0);
      const group = svgEl("g", { class: "edge", "data-edge": index });
      const d = `M${geo.start.x},${geo.start.y} Q${geo.control.x},${geo.control.y} ${geo.end.x},${geo.end.y}`;
      group.append(svgEl("path", { d, "marker-end": "url(#arrow)" }));
      const hit = svgEl("path", { d, class: "hit" });
      hit.addEventListener("click", () => go({ edge: index, node: null }));
      group.append(hit);
      edgeLayer.append(group);

      if (edge.label) {
        const width = Math.min(260, 24 + edge.label.length * 6.4);
        // When the visible segment is shorter than the label, lift the label off the line.
        const segment = Math.hypot(geo.end.x - geo.start.x, geo.end.y - geo.start.y);
        let { x: lx, y: ly } = geo.mid;
        if (!edge.curve && segment < width + 12) {
          const horizontal = Math.abs(geo.end.x - geo.start.x) >= Math.abs(geo.end.y - geo.start.y);
          if (horizontal) ly -= 16;
          else lx += width / 2 + 6;
        }
        const fo = svgEl("foreignObject", {
          x: lx - width / 2, y: ly - 11, width, height: 22, class: "edge-label", "data-edge": index,
        });
        const div = document.createElementNS(XHTML_NS, "div");
        const span = document.createElementNS(XHTML_NS, "span");
        span.textContent = edge.label;
        div.append(span);
        fo.append(div);
        fo.addEventListener("click", () => go({ edge: index, node: null }));
        labelLayer.append(fo);
      }
    });

    for (const n of view.nodes) {
      const b = nodeBox(n);
      const fo = svgEl("foreignObject", { x: b.x, y: b.y, width: b.w, height: b.h, class: "node", "data-node": n.id });
      fo.style.setProperty("--kind", kindColor(n.kind));
      const box = document.createElementNS(XHTML_NS, "div");
      box.className = "box";
      box.title = n.summary || "";
      const label = document.createElementNS(XHTML_NS, "div");
      label.className = "label";
      label.textContent = n.label;
      box.append(label);
      if (n.sub) {
        const sub = document.createElementNS(XHTML_NS, "div");
        sub.className = "sub";
        sub.textContent = n.sub;
        box.append(sub);
      }
      if (n.drill) {
        const drill = document.createElementNS(XHTML_NS, "div");
        drill.className = "drill";
        drill.textContent = "⤵";
        drill.title = "Open detailed diagram";
        drill.addEventListener("click", (event) => {
          event.stopPropagation();
          openView(n.drill);
        });
        box.append(drill);
      }
      fo.append(box);
      fo.addEventListener("click", () => go({ node: n.id, edge: null, toursOpen: false }));
      fo.addEventListener("dblclick", () => n.drill && openView(n.drill));
      fo.addEventListener("mouseenter", () => hover(n.id));
      fo.addEventListener("mouseleave", () => hover(null));
      nodeLayer.append(fo);
    }

    updateHighlights();
  }

  function edgeGeometry(a, b, curve) {
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = cb.x - ca.x;
    const dy = cb.y - ca.y;
    const len = Math.hypot(dx, dy) || 1;
    const mid = { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 };
    const control = { x: mid.x - (dy / len) * curve * len, y: mid.y + (dx / len) * curve * len };
    const start = clip(ca, a, control, 2);
    const end = clip(cb, b, control, 4);
    const labelPoint = {
      x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
      y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
    };
    return { start, end, control, mid: labelPoint };
  }

  // Point where the segment from the box center towards `toward` leaves the box, plus a gap.
  function clip(center, box, toward, gap) {
    const dx = toward.x - center.x;
    const dy = toward.y - center.y;
    if (dx === 0 && dy === 0) return center;
    const hw = box.w / 2 + gap;
    const hh = box.h / 2 + gap;
    const scale = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
    return { x: center.x + dx * scale, y: center.y + dy * scale };
  }

  let hovered = null;
  function hover(nodeId) {
    hovered = nodeId;
    updateHighlights();
  }

  function updateHighlights() {
    const view = ARCH.views[state.view];
    const focus = hovered || state.node;
    const tourNode = currentTourStep() && currentTourStep().view === state.view ? currentTourStep().node : null;
    svg.querySelectorAll(".node").forEach((fo) => {
      const id = fo.getAttribute("data-node");
      fo.classList.toggle("selected", id === state.node);
      fo.classList.toggle("tour", id === tourNode);
      const related = !focus || id === focus || view.edges.some((e) => (e.from === focus && e.to === id) || (e.to === focus && e.from === id));
      const edgeFocus = state.edge !== null && !hovered ? view.edges[state.edge] : null;
      const inEdge = edgeFocus && (edgeFocus.from === id || edgeFocus.to === id);
      fo.classList.toggle("dim", edgeFocus ? !inEdge : !related);
    });
    svg.querySelectorAll("[data-edge]").forEach((elem) => {
      const index = Number(elem.getAttribute("data-edge"));
      const edge = view.edges[index];
      const hi = focus ? edge.from === focus || edge.to === focus : state.edge === index;
      const dim = (focus && !hi) || (!focus && state.edge !== null && state.edge !== index);
      elem.classList.toggle("hi", hi);
      elem.classList.toggle("dim", Boolean(dim));
      const path = elem.querySelector && elem.querySelector("path");
      if (path) path.setAttribute("marker-end", hi ? "url(#arrow-hi)" : "url(#arrow)");
    });
  }

  // ---------------------------------------------------------------- header & legend

  function renderHeader() {
    const view = ARCH.views[state.view];
    const crumbs = $("breadcrumb");
    crumbs.replaceChildren();
    ancestors(state.view).forEach((id, i, all) => {
      if (i > 0) crumbs.append(el("span", { class: "sep", text: "›" }));
      if (i === all.length - 1) crumbs.append(el("span", { text: ARCH.views[id].title }));
      else crumbs.append(el("a", { href: "#view=" + id, text: ARCH.views[id].title, onclick: (e) => { e.preventDefault(); openView(id); } }));
    });
    $("level").textContent = `Level ${view.level}` + (view.level === 0 ? " · start here" : "");
    $("view-title").textContent = view.title;
    $("view-intro").innerHTML = view.intro || "";
    const up = $("up-btn");
    up.hidden = !view.parent;
    up.onclick = () => {
      const origin = drillOrigin(state.view);
      openView(view.parent, origin && origin.id);
    };
  }

  function renderLegend() {
    const used = new Set(ARCH.views[state.view].nodes.map((n) => n.kind));
    const legend = $("legend");
    legend.replaceChildren();
    for (const [kind, label] of Object.entries(KIND_LABELS)) {
      if (!used.has(kind)) continue;
      const swatch = el("i");
      swatch.style.background = kindColor(kind);
      legend.append(el("span", {}, [swatch, document.createTextNode(label)]));
    }
  }

  // ---------------------------------------------------------------- panel

  function currentTour() {
    return state.tour ? ARCH.tours.find((t) => t.id === state.tour) : null;
  }

  function currentTourStep() {
    const tour = currentTour();
    return tour ? tour.steps[state.step] : null;
  }

  function filesList(files) {
    const list = el("ul", { class: "files" });
    for (const path of files) {
      list.append(el("li", {}, [el("a", { href: sourceHref(path), target: "_blank", rel: "noopener", text: path })]));
    }
    return list;
  }

  function relationButton(edge, index, direction) {
    const view = ARCH.views[state.view];
    const otherId = direction === "out" ? edge.to : edge.from;
    const other = view.nodes.find((n) => n.id === otherId);
    const arrow = direction === "out" ? "→ " : "← ";
    return el("button", { class: "btn rel", onclick: () => go({ edge: index, node: null }) }, [
      document.createTextNode(arrow + other.label),
      edge.label ? el("small", { text: "  · " + edge.label }) : null,
    ]);
  }

  function toursMentioning(viewId, nodeId) {
    return ARCH.tours.filter((t) => t.steps.some((s) => s.view === viewId && (!nodeId || s.node === nodeId)));
  }

  function tourLinks(tours) {
    if (!tours.length) return null;
    const box = el("div");
    box.append(el("h3", { text: "In reading paths" }));
    for (const tour of tours) {
      const step = tour.steps.findIndex((s) => s.view === state.view && (!state.node || s.node === state.node));
      box.append(el("button", { class: "btn rel", onclick: () => startTour(tour.id, Math.max(0, step)) }, [document.createTextNode("📖 " + tour.title)]));
    }
    return box;
  }

  function renderNodePanel(node) {
    const frag = document.createDocumentFragment();
    const tag = el("span", { class: "kind-tag", text: KIND_LABELS[node.kind] || node.kind });
    tag.style.setProperty("--kind", kindColor(node.kind));
    tag.style.background = kindColor(node.kind);
    frag.append(tag, el("h2", { text: node.label }));
    if (node.sub) frag.append(el("div", { class: "muted", html: `<code>${escapeHtml(node.sub)}</code>` }));
    if (node.summary) frag.append(el("p", { class: "summary", text: node.summary }));
    if (node.details) frag.append(el("div", { html: node.details }));
    if (node.drill) {
      frag.append(el("div", { class: "actions" }, [
        el("button", { class: "btn primary", text: "Open detailed diagram ⤵", onclick: () => openView(node.drill) }),
      ]));
    }
    if (node.files && node.files.length) {
      frag.append(el("h3", { text: "Source files" }), filesList(node.files));
    }
    const view = ARCH.views[state.view];
    const outgoing = [];
    const incoming = [];
    view.edges.forEach((edge, index) => {
      if (edge.from === node.id) outgoing.push(relationButton(edge, index, "out"));
      if (edge.to === node.id) incoming.push(relationButton(edge, index, "in"));
    });
    if (outgoing.length || incoming.length) {
      frag.append(el("h3", { text: "Relationships" }), ...outgoing, ...incoming);
    }
    const tours = tourLinks(toursMentioning(state.view, node.id));
    if (tours) frag.append(tours);
    return frag;
  }

  function renderEdgePanel(edge) {
    const view = ARCH.views[state.view];
    const from = view.nodes.find((n) => n.id === edge.from);
    const to = view.nodes.find((n) => n.id === edge.to);
    const frag = document.createDocumentFragment();
    frag.append(el("span", { class: "kind-tag", text: "Relationship" }));
    frag.lastChild.style.background = "var(--edge-hi)";
    frag.append(el("h2", { text: `${from.label} → ${to.label}` }));
    if (edge.label) frag.append(el("p", { class: "summary", html: `<code>${escapeHtml(edge.label)}</code>` }));
    frag.append(el("div", { html: edge.text || `<p class="muted">${escapeHtml(from.label)} ${escapeHtml(edge.label || "relates to")} ${escapeHtml(to.label)}.</p>` }));
    frag.append(el("h3", { text: "Ends" }));
    for (const n of [from, to]) {
      frag.append(el("button", { class: "btn rel", onclick: () => go({ node: n.id, edge: null }) }, [
        document.createTextNode(n.label),
        n.summary ? el("small", { text: " — " + n.summary }) : null,
      ]));
    }
    return frag;
  }

  function renderViewPanel(view) {
    const frag = document.createDocumentFragment();
    const origins = view.parent ? ARCH.views[view.parent].nodes.filter((n) => n.drill === state.view) : [];
    const origin = origins.length === 1 ? origins[0] : null;
    frag.append(el("h2", { text: view.title }));
    if (origin && origin.summary) frag.append(el("p", { class: "summary", text: origin.summary }));
    if (origin && origin.files && origin.files.length) {
      frag.append(el("h3", { text: "Main files" }), filesList(origin.files));
    }
    frag.append(el("h3", { text: "Components in this diagram" }));
    for (const n of view.nodes) {
      frag.append(el("button", { class: "btn rel", onclick: () => go({ node: n.id, edge: null }) }, [
        document.createTextNode((n.drill ? "⤵ " : "") + n.label),
        n.summary ? el("small", { text: " — " + n.summary }) : null,
      ]));
    }
    const tours = tourLinks(toursMentioning(state.view, null));
    if (tours) frag.append(tours);
    return frag;
  }

  function renderToursPanel() {
    const frag = document.createDocumentFragment();
    frag.append(
      el("h2", { text: "Reading paths" }),
      el("p", { class: "muted", text: "Guided routes through the diagrams and the code. Start with “First day”, then follow only the path for the part you will work on." }),
    );
    const list = el("div", { class: "tour-list" });
    for (const tour of ARCH.tours) {
      list.append(el("button", { class: "btn", onclick: () => startTour(tour.id, 0) }, [
        el("b", { text: tour.title }),
        el("small", { text: `${tour.audience} · ${tour.steps.length} steps` }),
      ]));
    }
    frag.append(list);
    return frag;
  }

  function renderTourBanner(tour) {
    const step = tour.steps[state.step];
    const node = findNode(step.view, step.node);
    const wrap = el("div", { class: "tour-banner" });
    wrap.append(
      el("div", { html: `<b>📖 ${escapeHtml(tour.title)}</b> · step ${state.step + 1} of ${tour.steps.length}` }),
      el("p", { html: `<b>${escapeHtml(node ? node.label : step.node)}:</b> ${step.note}` }),
    );
    const nav = el("div", { class: "tour-nav" }, [
      el("button", { class: "btn", text: "← Previous", disabled: state.step === 0 ? "disabled" : null, onclick: () => startTour(tour.id, state.step - 1) }),
      el("button", { class: "btn ghost", text: "Exit path", onclick: () => go({ tour: null, step: 0 }) }),
      el("button", { class: "btn primary", text: state.step === tour.steps.length - 1 ? "Finish ✓" : "Next →", onclick: () => {
        if (state.step === tour.steps.length - 1) go({ tour: null, step: 0, toursOpen: true });
        else startTour(tour.id, state.step + 1);
      } }),
    ]);
    wrap.append(nav);
    const steps = el("ol", { class: "tour-steps" });
    tour.steps.forEach((s, i) => {
      const n = findNode(s.view, s.node);
      steps.append(el("li", {
        class: i === state.step ? "current" : i < state.step ? "done" : null,
        onclick: () => startTour(tour.id, i),
      }, [
        document.createTextNode(n ? n.label : s.node),
        el("small", { class: "muted", text: "  · " + ARCH.views[s.view].title }),
      ]));
    });
    wrap.append(steps);
    return wrap;
  }

  function startTour(tourId, step) {
    const tour = ARCH.tours.find((t) => t.id === tourId);
    const target = tour.steps[step];
    go({ tour: tourId, step, view: target.view, node: target.node, edge: null, toursOpen: false });
  }

  function renderPanel() {
    panel.replaceChildren();
    const tour = currentTour();
    if (tour) panel.append(renderTourBanner(tour));
    const view = ARCH.views[state.view];
    if (state.toursOpen) panel.append(renderToursPanel());
    else if (state.node) panel.append(renderNodePanel(findNode(state.view, state.node)));
    else if (state.edge !== null) panel.append(renderEdgePanel(view.edges[state.edge]));
    else panel.append(renderViewPanel(view));
    panel.scrollTop = 0;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---------------------------------------------------------------- search

  const index = [];
  for (const [viewId, view] of Object.entries(ARCH.views)) {
    for (const n of view.nodes) {
      const text = [n.label, n.sub, n.summary, (n.details || "").replace(/<[^>]+>/g, " "), (n.files || []).join(" ")].join(" ").toLowerCase();
      index.push({ viewId, node: n, text });
    }
  }

  function setupSearch() {
    const input = $("search");
    const results = $("search-results");
    let active = 0;
    let matches = [];
    function show() {
      const q = input.value.trim().toLowerCase();
      results.replaceChildren();
      if (!q) { results.hidden = true; return; }
      const terms = q.split(/\s+/);
      matches = index
        .filter((entry) => terms.every((t) => entry.text.includes(t)))
        .sort((a, b) => Number(b.node.label.toLowerCase().includes(q)) - Number(a.node.label.toLowerCase().includes(q)))
        .slice(0, 12);
      active = 0;
      if (!matches.length) results.append(el("button", { disabled: "disabled", text: "No matches" }));
      matches.forEach((m, i) => {
        results.append(el("button", { class: i === 0 ? "active" : null, onclick: () => pick(m) }, [
          el("b", { text: m.node.label }),
          el("small", { text: ARCH.views[m.viewId].title + (m.node.summary ? " — " + m.node.summary : "") }),
        ]));
      });
      results.hidden = false;
    }
    function pick(m) {
      results.hidden = true;
      input.value = "";
      openView(m.viewId, m.node.id);
    }
    input.addEventListener("input", show);
    input.addEventListener("keydown", (e) => {
      if (results.hidden) return;
      const buttons = [...results.querySelectorAll("button")];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons.forEach((b, i) => b.classList.toggle("active", i === active));
      } else if (e.key === "Enter" && matches[active]) {
        pick(matches[active]);
      } else if (e.key === "Escape") {
        results.hidden = true;
      }
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search")) results.hidden = true;
    });
  }

  // ---------------------------------------------------------------- boot

  function render() {
    renderHeader();
    renderLegend();
    renderDiagram();
    renderPanel();
  }

  $("tours-btn").addEventListener("click", () => {
    state.toursOpen = true;
    state.node = null;
    state.edge = null;
    renderPanel();
    updateHighlights();
  });

  const linkSelect = $("link-mode");
  linkSelect.value = linkMode;
  linkSelect.addEventListener("change", () => {
    linkMode = linkSelect.value;
    localStorage.setItem("arch-link-mode", linkMode);
    renderPanel();
  });

  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "Escape") {
      if (state.node || state.edge !== null) go({ node: null, edge: null });
      else if (ARCH.views[state.view].parent) $("up-btn").click();
    } else if (state.tour && e.key === "ArrowRight") {
      const tour = currentTour();
      if (state.step < tour.steps.length - 1) startTour(tour.id, state.step + 1);
    } else if (state.tour && e.key === "ArrowLeft") {
      if (state.step > 0) startTour(state.tour, state.step - 1);
    }
  });

  window.addEventListener("popstate", () => {
    readHash();
    render();
  });

  setupSearch();
  readHash();
  render();
})();

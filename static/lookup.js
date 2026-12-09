(function () {
  const canvas          = document.getElementById('calc-canvas-svg');
  const placeholder     = document.getElementById('calc-placeholder');
  const resultBanner    = document.getElementById('calc-result');
  const engineStatus    = document.getElementById('calc-engine-status');
  const consoleLog      = document.getElementById('calc-console-log');
  const modeHint        = document.getElementById('mode-hint');
  const modeAddBtn      = document.getElementById('mode-add');
  const modeDeleteBtn   = document.getElementById('mode-delete');
  const clearBtn        = document.getElementById('calc-clear');

  const statN        = document.getElementById('stat-n');
  const statGamma    = document.getElementById('stat-gamma');
  const statGammaU   = document.getElementById('stat-Gamma');
  const statGap      = document.getElementById('stat-gap');
  const statCount    = document.getElementById('stat-count');
  const statGammaRow = document.getElementById('stat-gamma-row');
  const statGammaURow = document.getElementById('stat-Gamma-row');
  const legendEl      = document.getElementById('calc-legend');

  const presetShape    = document.getElementById('preset-shape');
  const presetN        = document.getElementById('preset-n');
  const presetN2       = document.getElementById('preset-n2');
  const presetGenerate = document.getElementById('preset-generate');

  const qsTabSingle    = document.getElementById('quickstart-tab-single');
  const qsTabProduct   = document.getElementById('quickstart-tab-product');
  const qsSinglePanel  = document.getElementById('quickstart-single');
  const qsProductPanel = document.getElementById('quickstart-product');
  const productShape1  = document.getElementById('product-shape-1');
  const productN1      = document.getElementById('product-n-1');
  const productN1b     = document.getElementById('product-n-1b');
  const productShape2  = document.getElementById('product-shape-2');
  const productN2      = document.getElementById('product-n-2');
  const productN2b     = document.getElementById('product-n-2b');
  const productGenerate = document.getElementById('product-generate');
  const productSizeHint = document.getElementById('product-size-hint');

  // Show the second size field ("...,s") only when a shape needs two
  // sizes (currently just 'bipartite'); shared by the single-shape
  // selector and both product-factor selectors.
  function wireSecondSizeToggle(selectEl, secondInputEl) {
    const sync = () => secondInputEl.classList.toggle('hidden', selectEl.value !== 'bipartite');
    selectEl.addEventListener('change', sync);
    sync();
  }
  wireSecondSizeToggle(presetShape, presetN2);
  wireSecondSizeToggle(productShape1, productN1b);
  wireSecondSizeToggle(productShape2, productN2b);

  // Distinct hues, one per selected vertex, cycled if the set is larger.
  const PALETTE = [
    '#8B2635', '#287A5A', '#C49A4A', '#4A6FA5', '#A5507A',
    '#5B8C5A', '#B2743A', '#6B5B95', '#3A8FB2', '#B23A6B',
  ];

  function log(msg) {
    if (!consoleLog) return;
    const time = new Date().toLocaleTimeString('en-GB');
    const line = document.createElement('div');
    line.innerHTML = `<span class="text-outline">[${time}]</span> ${msg}`;
    consoleLog.appendChild(line);
    consoleLog.scrollTop = consoleLog.scrollHeight;
  }

  // ---------------------------------------------------------------
  // Graph state: a free-form, user-drawn graph. `nodes` is an array
  // of integer ids (never reused after deletion, so edges stay valid
  // references); `pos` maps id -> [x, y] in SVG user-space; `edges`
  // is an array of [u, v] pairs.
  // ---------------------------------------------------------------
  let nodes = [];
  let edges = [];
  const pos = {};
  let nextId = 0;

  let mode = 'add'; // 'add' | 'delete'
  let pendingEdgeFrom = null; // node id selected as the first endpoint of a new edge

  let engineReady = false;
  let pyodide = null;
  let lastMatch = null;
  let selectedSetKey = 'gamma_set'; // or 'Gamma_set'

  const NS = 'http://www.w3.org/2000/svg';

  const MODE_HINTS = {
    add: 'Click empty canvas to add a vertex. Click a vertex, then another, to toggle an edge between them.',
    delete: 'Click a vertex to delete it (and its edges). Click an edge to delete just that edge.',
  };

  function setMode(m) {
    mode = m;
    pendingEdgeFrom = null;
    modeAddBtn.classList.toggle('active', m === 'add');
    modeDeleteBtn.classList.toggle('active', m === 'delete');
    canvas.classList.toggle('mode-delete', m === 'delete');
    modeHint.textContent = MODE_HINTS[m];
    redraw();
  }

  modeAddBtn.addEventListener('click', () => setMode('add'));
  modeDeleteBtn.addEventListener('click', () => setMode('delete'));

  clearBtn.addEventListener('click', () => {
    nodes = [];
    edges = [];
    for (const k in pos) delete pos[k];
    nextId = 0;
    pendingEdgeFrom = null;
    log('Cleared.');
    scheduleCompute();
    redraw();
  });

  // ---------------------------------------------------------------
  // Quick start: generate a common shape as a starting point, still
  // freely editable afterwards (not a locked template).
  // ---------------------------------------------------------------
  function generatePreset(shape, n, n2) {
    nodes = [];
    edges = [];
    for (const k in pos) delete pos[k];
    nextId = 0;
    pendingEdgeFrom = null;

    const R = 150;

    if (shape === 'bipartite') {
      const r = Math.max(1, n), s = Math.max(1, n2 || 3);
      const partA = [], partB = [];
      const spacingA = 55, spacingB = 55;
      for (let i = 0; i < r; i++) {
        const id = nextId++;
        nodes.push(id); partA.push(id);
        pos[id] = [(i - (r - 1) / 2) * spacingA, -90];
      }
      for (let i = 0; i < s; i++) {
        const id = nextId++;
        nodes.push(id); partB.push(id);
        pos[id] = [(i - (s - 1) / 2) * spacingB, 90];
      }
      partA.forEach((a) => partB.forEach((b) => edges.push([a, b])));
      n = r; // for the log line below
    } else if (shape === 'complete') {
      n = Math.max(1, n);
      for (let i = 0; i < n; i++) {
        const id = nextId++;
        nodes.push(id);
        const a = (2 * Math.PI * i) / n - Math.PI / 2;
        pos[id] = [R * Math.cos(a), R * Math.sin(a)];
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) edges.push([i, j]);
      }
    } else if (shape === 'cycle') {
      n = Math.max(3, n);
      for (let i = 0; i < n; i++) {
        const id = nextId++;
        nodes.push(id);
        const a = (2 * Math.PI * i) / n - Math.PI / 2;
        pos[id] = [R * Math.cos(a), R * Math.sin(a)];
      }
      for (let i = 0; i < n; i++) edges.push([i, (i + 1) % n]);
    } else if (shape === 'path') {
      n = Math.max(2, n);
      for (let i = 0; i < n; i++) {
        const id = nextId++;
        nodes.push(id);
        pos[id] = [(i - (n - 1) / 2) * 70, 0];
      }
      for (let i = 0; i < n - 1; i++) edges.push([i, i + 1]);
    } else if (shape === 'star') {
      n = Math.max(1, n);
      const center = nextId++;
      nodes.push(center);
      pos[center] = [0, 0];
      for (let i = 0; i < n; i++) {
        const id = nextId++;
        nodes.push(id);
        const a = (2 * Math.PI * i) / n;
        pos[id] = [R * Math.cos(a), R * Math.sin(a)];
        edges.push([center, id]);
      }
    }

    const xs = nodes.map((id) => pos[id][0]);
    const ys = nodes.map((id) => pos[id][1]);
    const pad = 60;
    const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
    setViewBox(minX, minY, Math.max(200, maxX - minX), Math.max(200, maxY - minY));

    const sizeDesc = shape === 'bipartite' ? `r=${n}, s=${n2}` : `n=${n}`;
    log(`Generated ${shape} (${sizeDesc}) &mdash; edit freely from here.`);
    redraw();
    scheduleCompute();
  }

  presetGenerate.addEventListener('click', () => {
    const n = parseInt(presetN.value, 10) || 6;
    const n2 = parseInt(presetN2.value, 10) || 3;
    generatePreset(presetShape.value, n, n2);
  });

  // ---------------------------------------------------------------
  // Quick start: Cartesian product G x H. Pure local-layout helper
  // (no global state) -- `count` is the factor's ACTUAL vertex count
  // as built in Python (calc_builders.build_named_graph), so index 0
  // must mean the same vertex here as it does there: for 'star',
  // networkx's star_graph puts the centre at index 0 and the leaves
  // at 1..count-1; every other shape is plain 0..count-1.
  // ---------------------------------------------------------------
  function shapeLocalLayout(kind, count, R, partA) {
    const out = [];
    if (kind === 'star') {
      out.push([0, 0]);
      const leaves = Math.max(0, count - 1);
      for (let i = 0; i < leaves; i++) {
        const a = (2 * Math.PI * i) / Math.max(1, leaves);
        out.push([R * Math.cos(a), R * Math.sin(a)]);
      }
    } else if (kind === 'path') {
      for (let i = 0; i < count; i++) {
        out.push([(i - (count - 1) / 2) * (R * 0.7), 0]);
      }
    } else if (kind === 'bipartite') {
      // networkx's complete_bipartite_graph: part A = indices 0..r-1,
      // part B = indices r..count-1 (`partA` = r, passed in by the caller).
      const r = partA, s = count - partA;
      const spacing = R * 0.55;
      for (let i = 0; i < r; i++) out.push([(i - (r - 1) / 2) * spacing, -R * 0.6]);
      for (let i = 0; i < s; i++) out.push([(i - (s - 1) / 2) * spacing, R * 0.6]);
    } else {
      // 'complete' and 'cycle': a plain circle of `count` points
      for (let i = 0; i < count; i++) {
        const a = (2 * Math.PI * i) / count - Math.PI / 2;
        out.push([R * Math.cos(a), R * Math.sin(a)]);
      }
    }
    return out;
  }

  function setQuickstartTab(which) {
    qsTabSingle.classList.toggle('active', which === 'single');
    qsTabProduct.classList.toggle('active', which === 'product');
    qsSinglePanel.classList.toggle('hidden', which !== 'single');
    qsProductPanel.classList.toggle('hidden', which !== 'product');
  }
  qsTabSingle.addEventListener('click', () => setQuickstartTab('single'));
  qsTabProduct.addEventListener('click', () => setQuickstartTab('product'));
  setQuickstartTab('single');

  function shapeLabel(kind, n, nb) {
    if (kind === 'complete') return `K${n}`;
    if (kind === 'cycle') return `C${n}`;
    if (kind === 'path') return `P${n}`;
    if (kind === 'star') return `K(1,${n})`;
    if (kind === 'bipartite') return `K(${n},${nb})`;
    return kind;
  }

  async function buildCartesianProduct() {
    if (!engineReady) {
      productSizeHint.textContent = 'Python engine still loading…';
      return;
    }
    const kind1 = productShape1.value, n1raw = parseInt(productN1.value, 10) || 1;
    const kind2 = productShape2.value, n2raw = parseInt(productN2.value, 10) || 1;
    const n1braw = kind1 === 'bipartite' ? (parseInt(productN1b.value, 10) || 1) : null;
    const n2braw = kind2 === 'bipartite' ? (parseInt(productN2b.value, 10) || 1) : null;

    pyodide.globals.set('_prod_params_json', JSON.stringify({
      kind1, n1: n1raw, kind2, n2: n2raw, n1_b: n1braw, n2_b: n2braw,
    }));
    let data;
    try {
      const resultJson = pyodide.runPython(
        "import json\n" +
        "_pp = json.loads(_prod_params_json)\n" +
        "json.dumps(cartesian_product_layout_data(_pp['kind1'], _pp['n1'], _pp['kind2'], _pp['n2'], " +
        "_pp.get('n1_b'), _pp.get('n2_b')))\n"
      );
      data = JSON.parse(resultJson);
    } catch (err) {
      log(`<span style="color:#B23A48">Product build failed: ${err}</span>`);
      productSizeHint.textContent = 'Build failed: ' + err;
      return;
    }

    const { n1, n2, factor_coords: coords } = data;
    if (n1 * n2 > 160) {
      productSizeHint.textContent = `${n1}×${n2} = ${n1 * n2} vertices is too large for the live solver here — try smaller factors.`;
      return;
    }

    const MACRO_R = Math.max(140, 40 * n2);
    const MINI_R = Math.max(22, Math.min(55, 220 / n1));
    // for 'bipartite' factors, shapeLocalLayout needs part A's size (r)
    // specifically, i.e. the raw input, not the factor's total vertex count
    const macroPos = shapeLocalLayout(kind2, n2, MACRO_R, n2raw);
    const miniPos = shapeLocalLayout(kind1, n1, MINI_R, n1raw);

    nodes = [];
    edges = [];
    for (const k in pos) delete pos[k];
    nextId = 0;
    pendingEdgeFrom = null;

    const idMap = new Map(); // python product-id -> fresh local id
    data.nodes.forEach((pyId, i) => {
      const id = nextId++;
      idMap.set(pyId, id);
      nodes.push(id);
      const [g, h] = coords[i];
      pos[id] = [macroPos[h][0] + miniPos[g][0], macroPos[h][1] + miniPos[g][1]];
    });
    data.edges.forEach(([u, v]) => edges.push([idMap.get(u), idMap.get(v)]));

    const xs = nodes.map((id) => pos[id][0]);
    const ys = nodes.map((id) => pos[id][1]);
    const pad = 70;
    setViewBox(
      Math.min(...xs) - pad, Math.min(...ys) - pad,
      Math.max(200, Math.max(...xs) - Math.min(...xs) + 2 * pad),
      Math.max(200, Math.max(...ys) - Math.min(...ys) + 2 * pad),
    );

    const g1Label = kind1 === 'bipartite'
      ? shapeLabel(kind1, n1raw, n1 - n1raw)
      : shapeLabel(kind1, n1 - (kind1 === 'star' ? 1 : 0));
    const g2Label = kind2 === 'bipartite'
      ? shapeLabel(kind2, n2raw, n2 - n2raw)
      : shapeLabel(kind2, n2 - (kind2 === 'star' ? 1 : 0));
    productSizeHint.textContent = `${g1Label} □ ${g2Label}: ${nodes.length} vertices, ${edges.length} edges.`;
    log(`Built Cartesian product ${g1Label} &#9633; ${g2Label} &mdash; ${nodes.length} vertices, ${edges.length} edges.`);
    redraw();
    scheduleCompute();
  }

  productGenerate.addEventListener('click', buildCartesianProduct);

  // ---------------------------------------------------------------
  // Zoom / pan
  // ---------------------------------------------------------------
  let viewBoxState = { x: -260, y: -200, w: 520, h: 400 };

  function setViewBox(x, y, w, h) {
    viewBoxState = { x, y, w, h };
    canvas.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  }
  setViewBox(viewBoxState.x, viewBoxState.y, viewBoxState.w, viewBoxState.h);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const svgX = viewBoxState.x + (mouseX / rect.width) * viewBoxState.w;
    const svgY = viewBoxState.y + (mouseY / rect.height) * viewBoxState.h;

    const zoomFactor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const newW = Math.max(80, Math.min(4000, viewBoxState.w * zoomFactor));
    const newH = Math.max(60, Math.min(3000, viewBoxState.h * zoomFactor));

    const newX = svgX - (mouseX / rect.width) * newW;
    const newY = svgY - (mouseY / rect.height) * newH;
    setViewBox(newX, newY, newW, newH);
  }, { passive: false });

  function clientToSvgPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;
    return [
      viewBoxState.x + (mouseX / rect.width) * viewBoxState.w,
      viewBoxState.y + (mouseY / rect.height) * viewBoxState.h,
    ];
  }

  const DRAG_THRESHOLD = 5; // px in client space — below this, treat as a click

  // --- canvas-level (background) interaction: pan-drag vs click-to-add ---
  let bgDown = null; // { clientX, clientY, vb }

  canvas.addEventListener('mousedown', (e) => {
    if (e.target !== canvas) return; // a node/edge handles its own mousedown
    bgDown = { clientX: e.clientX, clientY: e.clientY, vb: { ...viewBoxState } };
  });

  window.addEventListener('mousemove', (e) => {
    if (draggingNodeId !== null) {
      const [svgX, svgY] = clientToSvgPoint(e.clientX, e.clientY);
      if (Math.hypot(e.clientX - dragStartClient.x, e.clientY - dragStartClient.y) > DRAG_THRESHOLD) {
        nodeDidDrag = true;
      }
      if (nodeDidDrag) {
        pos[draggingNodeId] = [svgX, svgY];
        redraw();
      }
      return;
    }
    if (!bgDown) return;
    const dx = e.clientX - bgDown.clientX;
    const dy = e.clientY - bgDown.clientY;
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return; // not yet a pan
    const rect = canvas.getBoundingClientRect();
    const svgDx = (dx / rect.width) * bgDown.vb.w;
    const svgDy = (dy / rect.height) * bgDown.vb.h;
    setViewBox(bgDown.vb.x - svgDx, bgDown.vb.y - svgDy, bgDown.vb.w, bgDown.vb.h);
    canvas.style.cursor = 'grabbing';
  });

  window.addEventListener('mouseup', (e) => {
    if (draggingNodeId !== null) {
      if (!nodeDidDrag) handleNodeClick(draggingNodeId);
      draggingNodeId = null;
      nodeDidDrag = false;
      canvas.style.cursor = '';
      return;
    }
    if (bgDown) {
      const dx = e.clientX - bgDown.clientX;
      const dy = e.clientY - bgDown.clientY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD && mode === 'add') {
        const [svgX, svgY] = clientToSvgPoint(e.clientX, e.clientY);
        addVertex(svgX, svgY);
      }
      bgDown = null;
      canvas.style.cursor = '';
    }
  });

  let draggingNodeId = null;
  let dragStartClient = null;
  let nodeDidDrag = false;

  // ---------------------------------------------------------------
  // Graph mutation
  // ---------------------------------------------------------------
  function addVertex(x, y) {
    const id = nextId++;
    nodes.push(id);
    pos[id] = [x, y];
    pendingEdgeFrom = null;
    log(`Added vertex <strong class="text-primary">v${id}</strong>.`);
    redraw();
    scheduleCompute();
  }

  function edgeIndex(u, v) {
    return edges.findIndex(([a, b]) => (a === u && b === v) || (a === v && b === u));
  }

  function toggleEdge(u, v) {
    const idx = edgeIndex(u, v);
    if (idx >= 0) {
      edges.splice(idx, 1);
      log(`Removed edge v${u}&ndash;v${v}.`);
    } else {
      edges.push([u, v]);
      log(`Added edge v${u}&ndash;v${v}.`);
    }
    scheduleCompute();
  }

  function deleteVertex(id) {
    nodes = nodes.filter((n) => n !== id);
    edges = edges.filter(([a, b]) => a !== id && b !== id);
    delete pos[id];
    if (pendingEdgeFrom === id) pendingEdgeFrom = null;
    log(`Deleted vertex v${id}.`);
    redraw();
    scheduleCompute();
  }

  function deleteEdge(u, v) {
    const idx = edgeIndex(u, v);
    if (idx >= 0) edges.splice(idx, 1);
    log(`Deleted edge v${u}&ndash;v${v}.`);
    redraw();
    scheduleCompute();
  }

  function handleNodeClick(id) {
    if (mode === 'delete') {
      deleteVertex(id);
      return;
    }
    // mode === 'add'
    if (pendingEdgeFrom === null) {
      pendingEdgeFrom = id;
      redraw();
    } else if (pendingEdgeFrom === id) {
      pendingEdgeFrom = null;
      redraw();
    } else {
      toggleEdge(pendingEdgeFrom, id);
      pendingEdgeFrom = null;
      redraw();
    }
  }

  // ---------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------
  function edgeKey(u, v) {
    return u < v ? `${u}-${v}` : `${v}-${u}`;
  }

  // Assigns each vertex in the currently-selected minimal set a stable
  // palette color, and returns { vertexColor: Map, edgeColor: Map }
  // mapping vertex id / "u-v" edge key -> hex color, built from that
  // vertex's private edge(s) (Proposition 2.1: minimality <=> every
  // selected vertex has a private edge). An edge covered by more than
  // one selected vertex (not private to any) gets no color.
  function buildPrivateColoring() {
    const vertexColor = new Map();
    const edgeColor = new Map();
    if (!lastMatch) return { vertexColor, edgeColor };

    const selected = (lastMatch[selectedSetKey] || []).slice().sort((a, b) => a - b);
    const privateMap = lastMatch[selectedSetKey === 'gamma_set' ? 'gamma_private' : 'Gamma_private'] || {};

    selected.forEach((v, i) => {
      const color = PALETTE[i % PALETTE.length];
      vertexColor.set(v, color);
      const privEdges = privateMap[String(v)] || privateMap[v] || [];
      privEdges.forEach(([a, b]) => edgeColor.set(edgeKey(a, b), color));
    });

    return { vertexColor, edgeColor };
  }

  function renderLegend(vertexColor) {
    if (!legendEl) return;
    if (!lastMatch || vertexColor.size === 0) {
      legendEl.innerHTML = '';
      return;
    }
    const privateMap = lastMatch[selectedSetKey === 'gamma_set' ? 'gamma_private' : 'Gamma_private'] || {};
    const rows = [...vertexColor.entries()].map(([v, color]) => {
      const privEdges = privateMap[String(v)] || privateMap[v] || [];
      const edgeStr = privEdges.length
        ? privEdges.map(([a, b]) => `v${a}&ndash;v${b}`).join(', ')
        : '<span class="italic text-on-surface-variant">none (not minimal)</span>';
      return `<div class="flex items-start gap-2 text-[11px]">
        <span class="mt-0.5 w-2.5 h-2.5 rounded-full shrink-0" style="background:${color}"></span>
        <span class="text-on-surface"><strong class="font-code">v${v}</strong> private: ${edgeStr}</span>
      </div>`;
    });
    legendEl.innerHTML =
      `<p class="text-[10.5px] font-bold uppercase tracking-wide text-on-surface-variant mb-1.5">Private edges</p>` +
      rows.join('');
  }

  function redraw() {
    canvas.innerHTML = '';
    placeholder.style.display = nodes.length ? 'none' : 'flex';

    const selected = lastMatch ? new Set(lastMatch[selectedSetKey] || []) : new Set();
    const { vertexColor, edgeColor } = buildPrivateColoring();
    renderLegend(vertexColor);

    const edgeGroup = document.createElementNS(NS, 'g');
    edges.forEach(([u, v]) => {
      if (!pos[u] || !pos[v]) return;
      const color = edgeColor.get(edgeKey(u, v));
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', pos[u][0]);
      line.setAttribute('y1', pos[u][1]);
      line.setAttribute('x2', pos[v][0]);
      line.setAttribute('y2', pos[v][1]);
      line.setAttribute('class', 'graph-edge graph-edge-hit');
      line.style.strokeWidth = color ? '4' : '3';
      if (color) {
        line.style.stroke = color;
        line.style.strokeOpacity = '0.9';
      }
      line.addEventListener('mousedown', (e) => e.stopPropagation());
      line.addEventListener('click', (e) => {
        e.stopPropagation();
        if (mode === 'delete') deleteEdge(u, v);
      });
      edgeGroup.appendChild(line);
    });
    canvas.appendChild(edgeGroup);

    const labelGroup = document.createElementNS(NS, 'g');
    const nodeGroup = document.createElementNS(NS, 'g');
    nodes.forEach((id) => {
      const [x, y] = pos[id];
      const isSelected = selected.has(id);
      const isPending = pendingEdgeFrom === id;
      const color = vertexColor.get(id);

      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', x);
      circle.setAttribute('cy', y);
      circle.setAttribute('r', 14);
      let cls = 'graph-node';
      if (isPending) cls += ' graph-node-pending';
      circle.setAttribute('class', cls);
      if (isSelected && color) {
        circle.style.fill = color;
        circle.style.filter = `drop-shadow(0 0 8px ${color}73)`;
      }
      circle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        draggingNodeId = id;
        dragStartClient = { x: e.clientX, y: e.clientY };
        nodeDidDrag = false;
      });
      nodeGroup.appendChild(circle);

      const label = document.createElementNS(NS, 'text');
      label.setAttribute('x', x);
      label.setAttribute('y', y + 4);
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('font-size', '11');
      label.setAttribute('font-family', 'JetBrains Mono, monospace');
      label.setAttribute('fill', '#F7F6F2');
      label.setAttribute('pointer-events', 'none');
      label.textContent = id;
      labelGroup.appendChild(label);
    });
    canvas.appendChild(nodeGroup);
    canvas.appendChild(labelGroup);
  }

  statGammaRow.addEventListener('click', () => {
    selectedSetKey = 'gamma_set';
    statGammaRow.classList.add('active-stat');
    statGammaURow.classList.remove('active-stat');
    redraw();
  });
  statGammaURow.addEventListener('click', () => {
    selectedSetKey = 'Gamma_set';
    statGammaURow.classList.add('active-stat');
    statGammaRow.classList.remove('active-stat');
    redraw();
  });

  // ---------------------------------------------------------------
  // Pyodide engine bootstrap — loads the exact ve_domination/core.py
  // source (plus the small calc_builders.py compute() dispatcher)
  // into a WebAssembly Python runtime, so every live result comes
  // from the same validated engine as the rest of the site.
  // ---------------------------------------------------------------
  async function bootEngine() {
    log('Initializing Pyodide runtime&hellip;');
    try {
      pyodide = await loadPyodide();
      log('Pyodide ready. Loading networkx&hellip;');
      try {
        await pyodide.loadPackage('networkx');
      } catch (e) {
        log('networkx not in Pyodide package set, installing via micropip&hellip;');
        await pyodide.loadPackage('micropip');
        const micropip = pyodide.pyimport('micropip');
        await micropip.install('networkx');
      }

      log('Fetching ve_domination/core.py&hellip;');
      const [coreSrc, buildersSrc] = await Promise.all([
        fetch('assets/py/core.py').then((r) => r.text()),
        fetch('assets/py/calc_builders.py').then((r) => r.text()),
      ]);
      pyodide.runPython(coreSrc);
      pyodide.runPython(buildersSrc);
      log('Engine loaded. VEDominationAnalyzer ready.');

      engineReady = true;
      engineStatus.style.display = 'none';
      scheduleCompute();
    } catch (err) {
      log('<span style="color:#B23A48">Engine load failed: ' + err + '</span>');
      engineStatus.textContent =
        'Could not load the Python engine (' + err + '). Try reloading the page.';
      engineStatus.classList.add('text-red-400');
    }
  }

  function computeLive(nodeIds, edgeList) {
    const params = { nodes: nodeIds, edges: edgeList };
    pyodide.globals.set('_params_json', JSON.stringify(params));
    const resultJson = pyodide.runPython(
      "import json\n" +
      "_params = json.loads(_params_json)\n" +
      "json.dumps(compute('custom', _params))\n"
    );
    return JSON.parse(resultJson);
  }

  let debounceTimer = null;
  function scheduleCompute() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(updateResult, 150);
  }

  async function updateResult() {
    statN.textContent = `${nodes.length} / ${edges.length}`;

    if (!nodes.length) {
      lastMatch = null;
      resultBanner.className = 'glass-panel p-4 rounded-xl shadow-lg border-l-4 border-outline-variant/40 text-sm text-on-surface italic';
      resultBanner.textContent = 'Draw a graph to compute its ve-domination numbers.';
      statGamma.textContent = '—'; statGammaU.textContent = '—';
      statGap.textContent = '—'; statCount.textContent = '—';
      redraw();
      return;
    }

    if (!engineReady) {
      resultBanner.textContent = 'Python engine still loading…';
      return;
    }

    resultBanner.className = 'glass-panel p-4 rounded-xl shadow-lg border-l-4 border-outline-variant/40 text-sm text-on-surface italic';
    resultBanner.textContent = 'Computing…';

    const nodeIds = nodes.slice();
    const edgeList = edges.map(([u, v]) => [u, v]);

    let match;
    const t0 = performance.now();
    try {
      match = computeLive(nodeIds, edgeList);
    } catch (err) {
      log(`<span style="color:#B23A48">Computation failed: ${err}</span>`);
      resultBanner.className = 'glass-panel p-4 rounded-xl shadow-lg border-l-4 border-error text-sm';
      resultBanner.textContent = 'Computation failed: ' + err;
      return;
    }
    const elapsedMs = Math.round(performance.now() - t0);

    log(`Running vertex-edge domination backtracking solver&hellip; ` +
        `(${match.nodes.length} vertices, ${match.edges.length} edges)`);
    log(`Done in ${elapsedMs}ms. ` +
        `&gamma;<sub>ve</sub> = ${match.gamma_ve}, &Gamma;<sub>ve</sub> = ${match.Gamma_ve}, ` +
        `${match.minimal_set_count} minimal sets found.`);

    resultBanner.className = 'glass-panel p-4 rounded-xl shadow-lg border-l-4 text-sm font-bold ' +
      (match.well ? 'border-secondary text-secondary' : 'border-error text-error');
    resultBanner.innerHTML = match.well
      ? '&#10003; Well ve-dominated!'
      : `Not well ve-dominated (gap = ${match.gap})`;

    statGamma.textContent = match.gamma_ve;
    statGammaU.textContent = match.Gamma_ve;
    statGap.textContent = match.gap;
    statCount.textContent = match.minimal_set_count;

    const STAT_BASE = 'font-code text-sm font-bold ';
    statGamma.className = STAT_BASE + (match.well ? 'text-secondary' : 'text-primary');
    statGammaU.className = STAT_BASE + (match.well ? 'text-secondary' : 'text-tertiary-container');

    lastMatch = match;
    redraw();
  }

  setMode('add');
  redraw();
  bootEngine();
})();

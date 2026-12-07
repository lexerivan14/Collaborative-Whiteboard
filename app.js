(() => {
  'use strict';


  const COLORS = [
    { name: 'Charcoal', hex: '#37352F' },
    { name: 'Warm gray', hex: '#787774' },
    { name: 'Terracotta', hex: '#E03E3E' },
    { name: 'Ochre', hex: '#D9730D' },
    { name: 'Sage', hex: '#0F7B6C' },
    { name: 'Dusty blue', hex: '#0B6E99' },
  ];
  const GRID = { gap: 24, dot: '#E2E2E0', radius: 1 };
  const ERASER_SCALE = 3;   // eraser is 3× the chosen thickness
  const MIN_DIST = 0.75;    // CSS px; drop points closer than this


  /** @type {{id:string, points:{x:number,y:number}[], color:string, width:number, tool:'pen'|'eraser'}[]} */
  const strokes = [];
  let current = null;
  let activePointerId = null;
  let tool = 'pen';
  let color = COLORS[0].hex;
  let width = 4;
  let needsRender = true;
  let committedDirty = true;

  window.whiteboard = { strokes, toJSON: () => JSON.stringify(strokes) };

  
  const gridCanvas = document.getElementById('grid');
  const gctx = gridCanvas.getContext('2d');
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const committed = document.createElement('canvas');
  const cctx = committed.getContext('2d');

  let cssW = 0, cssH = 0, dpr = 1;

  function resize() {
    dpr = window.devicePixelRatio || 1;
    cssW = window.innerWidth;
    cssH = window.innerHeight;
    for (const c of [gridCanvas, canvas, committed]) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
    }
    for (const g of [gctx, ctx, cctx]) g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawGrid();
    committedDirty = true;
    needsRender = true;
  }

  function drawGrid() {
    gctx.clearRect(0, 0, cssW, cssH);
    gctx.fillStyle = GRID.dot;
    // Snap dot centres to device pixels so they stay crisp at any DPR.
    const snap = (v) => Math.round(v * dpr) / dpr;
    gctx.beginPath();
    for (let y = GRID.gap / 2; y < cssH; y += GRID.gap) {
      for (let x = GRID.gap / 2; x < cssW; x += GRID.gap) {
        const sx = snap(x), sy = snap(y);
        gctx.moveTo(sx + GRID.radius, sy);
        gctx.arc(sx, sy, GRID.radius, 0, Math.PI * 2);
      }
    }
    gctx.fill();
  }

  window.addEventListener('resize', resize);
  (function watchDpr() {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
  })();
  resize();


  function drawStroke(g, s) {
    const pts = s.points;
    if (!pts.length) return;
    g.save();
    g.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
    g.strokeStyle = g.fillStyle = s.color;
    g.lineWidth = s.width;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    if (pts.length === 1) {
      g.arc(pts[0].x, pts[0].y, s.width / 2, 0, Math.PI * 2);
      g.fill();
    } else {
      // Quadratic curves through midpoints give a smooth line.
      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      g.lineTo(last.x, last.y);
      g.stroke();
    }
    g.restore();
  }

  function render() {
    if (needsRender) {
      if (committedDirty) {
        cctx.clearRect(0, 0, cssW, cssH);
        for (const s of strokes) drawStroke(cctx, s);
        committedDirty = false;
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(committed, 0, 0);
      ctx.restore();
      if (current) drawStroke(ctx, current);
      needsRender = false;
    }
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);

  // ---------- Pointer input ----------
  const pointFrom = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: +(e.clientX - r.left).toFixed(2), y: +(e.clientY - r.top).toFixed(2) };
  };

  function addPoint(p) {
    const pts = current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < MIN_DIST) return;
    pts.push(p);
  }

  const newId = () => (crypto.randomUUID ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    hideTip();
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    current = {
      id: newId(),
      points: [pointFrom(e)],
      color: tool === 'eraser' ? '#000000' : color,
      width: tool === 'eraser' ? width * ERASER_SCALE : width,
      tool,
    };
    needsRender = true;
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId || !current) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (events.length) events.forEach((ev) => addPoint(pointFrom(ev)));
    else addPoint(pointFrom(e));
    needsRender = true;
  });

  function endStroke(e) {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    if (!current) return;
    if (e.type === 'pointerup') addPoint(pointFrom(e));
    strokes.push(current);
    drawStroke(cctx, current);
    current = null;
    needsRender = true;
    changed();
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('lostpointercapture', endStroke);


  const penBtn = document.getElementById('penBtn');
  const eraserBtn = document.getElementById('eraserBtn');
  const widthBtns = [...document.querySelectorAll('[data-width]')];
  const colorWrap = document.getElementById('colors');
  const hint = document.getElementById('hint');
  const statusEl = document.getElementById('status');

  const swatches = COLORS.map(({ name, hex }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--c', hex);
    b.setAttribute('aria-label', name);
    b.dataset.tip = name;
    b.addEventListener('click', () => { color = hex; setTool('pen'); });
    colorWrap.appendChild(b);
    return { b, hex };
  });

  function sync() {
    penBtn.setAttribute('aria-pressed', String(tool === 'pen'));
    eraserBtn.setAttribute('aria-pressed', String(tool === 'eraser'));
    widthBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width)));
    swatches.forEach(({ b, hex }) => b.setAttribute('aria-pressed', String(hex === color)));
    canvas.classList.toggle('eraser', tool === 'eraser');
  }

  function setTool(t) { tool = t; sync(); }
  function setWidth(w) { width = w; sync(); }

  penBtn.addEventListener('click', () => setTool('pen'));
  eraserBtn.addEventListener('click', () => setTool('eraser'));
  widthBtns.forEach((b) => b.addEventListener('click', () => setWidth(Number(b.dataset.width))));

  function changed() {
    hint.classList.toggle('gone', strokes.length > 0);
    statusEl.textContent = strokes.length + (strokes.length === 1 ? ' stroke' : ' strokes');
  }

  function undo() {
    if (current || !strokes.length) return;
    strokes.pop();
    committedDirty = needsRender = true;
    changed();
  }
  document.getElementById('undoBtn').addEventListener('click', undo);


  const clearBtn = document.getElementById('clearBtn');
  let clearTimer = null;
  function disarmClear() {
    clearTimeout(clearTimer);
    clearTimer = null;
    clearBtn.classList.remove('confirm');
    clearBtn.dataset.tip = 'Clear board';
    clearBtn.setAttribute('aria-label', 'Clear board');
  }
  clearBtn.addEventListener('click', () => {
    if (!strokes.length) return;
    if (!clearTimer) {
      clearBtn.classList.add('confirm');
      clearBtn.dataset.tip = 'Click again to clear';
      clearBtn.setAttribute('aria-label', 'Click again to clear the board');
      showTip(clearBtn);
      clearTimer = setTimeout(() => { disarmClear(); hideTip(); }, 3000);
      return;
    }
    disarmClear();
    strokes.length = 0;
    committedDirty = needsRender = true;
    changed();
    showTip(clearBtn, 'Board cleared');
  });


  const copyBtn = document.getElementById('copyBtn');
  copyBtn.addEventListener('click', async () => {
    const json = JSON.stringify(strokes, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showTip(copyBtn, strokes.length ? 'Copied ' + strokes.length + ' strokes' : 'Copied empty board');
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = 'whiteboard-strokes.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });

  const tip = document.getElementById('tip');
  let tipTimer = null;
  function showTip(el, text) {
    clearTimeout(tipTimer);
    tip.textContent = text || el.dataset.tip;
    if (!text && el.dataset.key) {
      const k = document.createElement('kbd');
      k.textContent = /Mac|iP/.test(navigator.platform) ? el.dataset.key : el.dataset.key.replace('⌘', 'Ctrl+');
      tip.appendChild(k);
    }
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), window.innerWidth - t.width - 8);
    tip.style.left = left + 'px';
    tip.style.top = (r.top - t.height - 8) + 'px';
    tip.classList.add('show');
    if (text) tipTimer = setTimeout(hideTip, 1400);
  }
  function hideTip() { clearTimeout(tipTimer); tip.classList.remove('show'); }

  let hoverTimer = null;
  document.querySelector('.toolbar').addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el || e.pointerType === 'touch') return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showTip(el), tip.classList.contains('show') ? 0 : 350);
  });
  document.querySelector('.toolbar').addEventListener('pointerout', (e) => {
    if (e.relatedTarget && e.target.closest('[data-tip]') === e.relatedTarget.closest?.('[data-tip]')) return;
    clearTimeout(hoverTimer);
    if (!clearTimer) hideTip();
  });
  document.querySelector('.toolbar').addEventListener('focusin', (e) => {
    const el = e.target.closest('[data-tip]');
    if (el && el.matches(':focus-visible')) showTip(el);
  });
  document.querySelector('.toolbar').addEventListener('focusout', hideTip);


  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'p') setTool('pen');
    else if (k === 'e') setTool('eraser');
    else if (k === '1') setWidth(2);
    else if (k === '2') setWidth(4);
    else if (k === '3') setWidth(8);
  });

  sync();
  changed();
})();

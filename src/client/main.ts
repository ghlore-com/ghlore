// The only script on ghlore pages (site and CLI). No dependencies, no network calls, no inline
// handlers: it enhances server-rendered HTML with the copy button, the page filter and the graph.

/** Clipboard API first; falls back to a temporary textarea + execCommand for older or embedded browsers. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "visually-hidden";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function setupCopyButtons(): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("button[data-copy-from]")) {
    btn.addEventListener("click", () => {
      const source = document.getElementById(btn.dataset["copyFrom"] ?? "");
      const text = source instanceof HTMLTemplateElement ? (source.content.textContent ?? "") : (source?.textContent ?? "");
      const status = btn.parentElement?.querySelector<HTMLElement>("[data-copy-status]");
      void copyText(text.trim()).then((ok) => {
        if (status) status.textContent = ok ? "Copied. Paste it into your agent." : "Couldn't copy. Use “View the prompt” instead.";
        if (ok) {
          btn.classList.add("done");
          setTimeout(() => btn.classList.remove("done"), 1600);
        }
      });
    });
  }
}

function setupFilter(): void {
  const input = document.getElementById("filter");
  if (!(input instanceof HTMLInputElement)) return;
  const items = [...document.querySelectorAll<HTMLElement>(".tree li.page")];
  const folders = [...document.querySelectorAll<HTMLElement>(".tree li.folder")];
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    for (const li of items) li.hidden = q !== "" && !(li.dataset["filter"] ?? "").includes(q);
    for (const f of folders) f.hidden = q !== "" && f.querySelector("li.page:not([hidden])") === null;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
      e.preventDefault();
      input.focus();
    }
  });
}

interface GraphData {
  nodes: { id: string; title: string; type: string | null }[];
  edges: [number, number][];
}

/** A small force-directed layout on a canvas. Clicking a node opens its page. */
function setupGraph(): void {
  const canvas = document.getElementById("graph");
  const dataEl = document.getElementById("graph-data");
  if (!(canvas instanceof HTMLCanvasElement) || !dataEl) return;
  let data: GraphData;
  try {
    data = JSON.parse(dataEl.textContent ?? "") as GraphData;
  } catch {
    return;
  }
  const links = new Map<string, string>();
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".tree li.page a")) {
    const id = a.closest<HTMLElement>("li.page")?.dataset["path"];
    if (id) links.set(id, a.href);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const resize = (): void => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  };
  resize();
  const W = (): number => canvas.width / dpr;
  const H = (): number => canvas.height / dpr;
  const nodes = data.nodes.map((n, i) => ({
    ...n,
    x: W() / 2 + Math.cos(i) * 120 * Math.random(),
    y: H() / 2 + Math.sin(i) * 80 * Math.random(),
    vx: 0,
    vy: 0,
    deg: 0,
  }));
  for (const [a, b] of data.edges) {
    const na = nodes[a];
    const nb = nodes[b];
    if (na && nb) {
      na.deg++;
      nb.deg++;
    }
  }
  const style = getComputedStyle(document.documentElement);
  const fg = style.getPropertyValue("--fg").trim() || "#ddd";
  const muted = style.getPropertyValue("--line").trim() || "#444";
  const accent = style.getPropertyValue("--accent").trim() || "#e8875b";
  let hover: (typeof nodes)[number] | null = null;
  let ticks = 0;

  const step = (): void => {
    const cx = W() / 2;
    const cy = H() / 2;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (!a) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (!b) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = Math.max(dx * dx + dy * dy, 25);
        const f = 900 / d2;
        a.vx += dx * f * 0.05;
        a.vy += dy * f * 0.05;
        b.vx -= dx * f * 0.05;
        b.vy -= dy * f * 0.05;
      }
      a.vx += (cx - a.x) * 0.002;
      a.vy += (cy - a.y) * 0.004;
    }
    for (const [ia, ib] of data.edges) {
      const a = nodes[ia];
      const b = nodes[ib];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - 70) * 0.01;
      a.vx += (dx / d) * f;
      a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f;
      b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      n.vx *= 0.82;
      n.vy *= 0.82;
      n.x = Math.min(W() - 10, Math.max(10, n.x + n.vx));
      n.y = Math.min(H() - 10, Math.max(10, n.y + n.vy));
    }
  };

  const draw = (): void => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W(), H());
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1;
    for (const [ia, ib] of data.edges) {
      const a = nodes[ia];
      const b = nodes[ib];
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.font = "12px system-ui, sans-serif";
    for (const n of nodes) {
      const r = 3 + Math.min(n.deg, 10) * 0.6;
      ctx.fillStyle = n === hover ? accent : fg;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (n === hover || nodes.length <= 40 || n.deg >= 4) {
        ctx.fillStyle = n === hover ? accent : fg;
        ctx.globalAlpha = n === hover ? 1 : 0.7;
        ctx.fillText(n.title.slice(0, 40), n.x + r + 3, n.y + 4);
        ctx.globalAlpha = 1;
      }
    }
  };

  const loop = (): void => {
    if (ticks < 400) {
      step();
      ticks++;
      draw();
      requestAnimationFrame(loop);
    }
  };
  loop();

  const at = (e: MouseEvent): (typeof nodes)[number] | null => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best: (typeof nodes)[number] | null = null;
    let bestD = 14 * 14;
    for (const n of nodes) {
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  };
  canvas.addEventListener("mousemove", (e) => {
    const h = at(e);
    if (h !== hover) {
      hover = h;
      canvas.classList.toggle("hovering", h !== null);
      draw();
    }
  });
  canvas.addEventListener("click", (e) => {
    const n = at(e);
    const href = n ? links.get(n.id) : undefined;
    if (href) window.location.href = href;
  });
  window.addEventListener("resize", () => {
    resize();
    draw();
  });
}

setupCopyButtons();
setupFilter();
setupGraph();

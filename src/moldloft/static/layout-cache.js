// Persist only numbers indexed by the current projection. Node IDs, group
// names, text and proposal data never enter browser storage.
const storageKey = 'moldloft.geometry.v1';
const maxBytes = 512 * 1024;

export function geometryKey(projection) {
  const shape = node => [node.id, node.width, node.height, node.children?.map(shape)];
  return JSON.stringify([projection.research, projection.children.map(shape), projection.edges.map(edge => [
    edge.id, edge.sources, edge.targets, edge.labels?.map(label => [label.text, label.width, label.height]),
  ])]);
}

const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children || [])]);

export function packGeometry(projection, layout) {
  const nodes = flatten(projection.children);
  const indices = new Map(nodes.map((n, i) => [n.id, i]));
  const placed = new Map(flatten(layout.children).map(n => [n.id, n]));
  const routed = new Map(layout.edges.map(e => [e.id, e]));
  const boxes = nodes.map(({id}) => {
    const {x, y, width, height} = placed.get(id);
    return [x, y, width, height];
  });
  const routes = projection.edges.map(({id}) => {
    const edge = routed.get(id);
    const lines = edge.sections.map(s => [
      s.outgoingSections?.length ? 1 : 0,
      ...[s.startPoint, ...(s.bendPoints || []), s.endPoint].flatMap(p => [p.x, p.y]),
    ]);
    return [indices.get(edge.container) ?? -1, lines, (edge.labels || []).map(l => [l.x, l.y])];
  });
  return [layout.width, layout.height, boxes, routes];
}

export function unpackGeometry(projection, data) {
  const check = ok => { if (!ok) throw new Error('Invalid cached geometry'); };
  const [width, height, boxes, routes] = data;
  check(data.flat(Infinity).every(Number.isFinite) && width > 0 && height > 0);
  const ids = [];
  const position = node => {
    const [x, y, w, h] = boxes[ids.length];
    check(w > 0 && h > 0);
    ids.push(node.id);
    return {id: node.id, x, y, width: w, height: h, children: node.children?.map(position)};
  };
  const children = projection.children.map(position);
  check(ids.length === boxes.length && routes.length === projection.edges.length);
  const edges = projection.edges.map(({id, sources, targets, labels = []}, i) => {
    const [container, lines, anchors] = routes[i];
    check((container === -1 || ids[container]) && lines.length && anchors.length === labels.length);
    const sections = lines.map(([continues, ...xy]) => {
      check(xy.length >= 4 && xy.length % 2 === 0);
      const points = [];
      for (let i = 0; i < xy.length; i += 2) points.push({x: xy[i], y: xy[i + 1]});
      return {startPoint: points[0], endPoint: points.at(-1), bendPoints: points.slice(1, -1),
        outgoingSections: continues ? [true] : []};
    });
    return {id, sources, targets, container: ids[container] ?? projection.id, sections,
      labels: labels.map((l, i) => ({...l, x: anchors[i][0], y: anchors[i][1]}))};
  });
  return {id: projection.id, width, height, children, edges};
}

export function whenIdle(callback) {
  if (globalThis.requestIdleCallback) requestIdleCallback(callback);
  else setTimeout(callback, 40);
}

function entries() {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

export async function cachedLayout(projection, key, compute) {
  let digest;
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    const hit = entries().find(([id]) => id === digest);
    if (hit) return unpackGeometry(projection, hit[1]);
  } catch { /* Private browsing, non-secure origins and invalid entries are cache misses. */ }
  const result = await compute();
  if (digest && result.children.length) whenIdle(() => {
    try {
      const saved = entries().filter(([id]) => id !== digest).slice(0, 7);
      saved.unshift([digest, packGeometry(projection, result)]);
      let text = JSON.stringify(saved);
      while (text.length > maxBytes && saved.length > 1) {
        saved.pop();
        text = JSON.stringify(saved);
      }
      if (text.length <= maxBytes) localStorage.setItem(storageKey, text);
    } catch { /* Storage is optional. */ }
  });
  return result;
}

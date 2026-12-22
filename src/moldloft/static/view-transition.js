import {reviewPose, routePath} from './connectors.js';

// Only the canvas visits the intermediate layout. The store, inspector and
// history already describe the requested destination.
export function viewPath(from, to, reduced = false) {
  return !from || from === to || reduced || from === 'all' || to === 'all' ? [to] : ['all', to];
}

// 虚拟镜头信息 · 两个视角共用 camera.js 的离轴透视。将旧卡面投影通过目标
// 相机的逆平移、逆缩放转到新图坐标。卡面和路径使用同一段缓动，光影在落点恢复。
export function startPose(point, before, after) {
  return {
    x: (before.x + before.k * point.x - after.x) / after.k,
    y: (before.y + before.k * point.y - after.y) / after.k,
    k: before.k * (point.k ?? 1) / after.k,
  };
}

export function animateView(before, after, duration) {
  const animations = [];
  const play = (node, frames) => {
    const animation = node.animate(frames, {duration, easing: 'cubic-bezier(.38,0,.22,1)', fill: 'both'});
    animations.push(animation);
  };
  const translate = ({x, y, k = 1}) => `translate(${x}px, ${y}px) scale(${k})`;
  const enter = [{opacity: 0}, {opacity: 0, offset: .4}, {}];
  before.layer.setAttribute('aria-hidden', 'true');
  before.layer.classList.add('departing');
  for (const focusable of before.layer.querySelectorAll('[tabindex]')) focusable.removeAttribute('tabindex');
  const startPlanes = new Map();
  for (const [id, card] of after.cards) {
    const old = before.positions.get(id);
    if (old) {
      before.cards.get(id).remove();
      const start = startPose(old.drawn || old, before.camera, after.camera);
      const end = after.positions.get(id);
      startPlanes.set(end, {x:start.x-end.x*start.k, y:start.y-end.y*start.k, scale:start.k});
      play(card, [
        {transform: translate(start)},
        {transform: translate(end.drawn || end)},
      ]);
    } else play(card, enter);
  }
  // Keep the new routes attached even while the cards are travelling.
  // Both keyframes use the same bends, number of points and easing.
  before.layer.children[1].setAttribute('visibility', 'hidden');
  for (const {from, to, origin, sections, labels} of after.floating?.edges || []) {
    if (!startPlanes.has(from) && !startPlanes.has(to)) continue;
    const a = startPlanes.get(from) || from.plane, b = startPlanes.get(to) || to.plane;
    for (const {points, paths} of sections) {
      const d = routePath(points, a, b, origin);
      for (const path of paths) play(path, [{d:`path("${d}")`}, {d:`path("${path.getAttribute('d')}")`}]);
    }
    for (const {node, anchor} of labels) if (anchor) {
      const pose = (u,v) => translate(reviewPose(anchor, u, v, origin, after.camera.k));
      play(node, [{transform:pose(a,b)}, {transform:pose(from.plane,to.plane)}]);
    }
  }
  play(after.layer.children[0], enter);
  play(after.layer.children[1], enter);
  play(before.layer, [{opacity: 1}, {opacity: 0, offset: .48}, {opacity: 0}]);
  const done = Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
    before.layer.remove();
    before.edgeDefs.remove();
    for (const animation of animations) animation.cancel();
  });
  return {done, finish: () => animations.forEach(animation => animation.finish())};
}

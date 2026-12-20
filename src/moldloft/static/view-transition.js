// Only the canvas visits the intermediate layout. The store, inspector and
// history already describe the requested destination.
export function viewPath(from, to, reduced = false) {
  return !from || from === to || reduced || from === 'all' || to === 'all' ? [to] : ['all', to];
}

// Express the old screen position in the new camera's coordinates.
export function startPose(point, before, after) {
  return {
    x: (before.x + before.k * point.x - after.x) / after.k,
    y: (before.y + before.k * point.y - after.y) / after.k,
    k: before.k / after.k,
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
  for (const [id, card] of after.cards) {
    const old = before.positions.get(id);
    if (old) {
      before.cards.get(id).remove();
      play(card, [
        {transform: translate(startPose(old, before.camera, after.camera))},
        {transform: translate(after.positions.get(id))},
      ]);
    } else play(card, enter);
  }
  // Routes and compound frames belong to a specific layout. Cross-fade
  // them rather than interpolating unrelated orthogonal segments.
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

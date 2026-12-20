// Keep the vector scene fixed while a gesture is in flight. The temporary
// transform maps its existing screen coordinates to the latest camera.
export function cameraDelta(from, to) {
  const scale = to.k / from.k;
  return {x: to.x - scale * from.x, y: to.y - scale * from.y, scale};
}

export class CameraMotion {
  constructor(surface, commit) {
    this.surface = surface;
    this.commit = commit;
    this.frame = null;
    this.base = null;
  }

  begin(camera) {
    if (this.base) return;
    this.base = {...camera};
    this.settled = new Promise(resolve => { this.resolve = resolve; });
    this.surface.classList.add('moving');
  }

  update(camera) {
    if (!this.base) return this.commit();
    this.latest = camera;
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const {x, y, scale} = cameraDelta(this.base, this.latest);
      this.surface.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    });
  }

  finish() {
    if (!this.base) return;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.base = null;
    this.commit();
    this.surface.style.transform = '';
    this.surface.classList.remove('moving');
    this.resolve();
    this.resolve = this.settled = null;
  }
}

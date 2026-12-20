import {PaneLayout} from './panes.js';
import {byId} from './ui.js';

const modes = ['overview','graph','list'];

export function readMode(params) {
  const value = params.get('mode');
  if (modes.includes(value)) return value;
  // Pre-overview deep links continue to address the graph.
  return ['graph','view','item','local','scope'].some(key => params.has(key)) ? 'graph' : 'overview';
}

function closeMenus(keep) {
  for (const menu of document.querySelectorAll('.menu[open]')) {
    if (menu !== keep) menu.open = false;
  }
}

// The full-size panes keep their saved widths while narrow screens borrow the
// same DOM as temporary drawers. Never detach an active editor.
export class Shell {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.root = document.querySelector('.workspace');
    this.narrow = matchMedia('(max-width: 960px)');
    this.panes = new PaneLayout(this.root, {
      leftSplit: byId('split-left'), rightSplit: byId('split-right'),
      leftToggle: byId('toggle-left'), rightToggle: byId('toggle-right'),
      onToggle: side => this.toggle(side),
    });
    this.narrow.onchange = () => this.sync('resize');
    for (const name of modes) byId(name+'-mode').onclick = () => actions.mode(name);
    byId('close-index').onclick = () => this.toggle('left');
    byId('close-detail').onclick = () => this.toggle('right');
    byId('shade').onclick = () => this.toggle(this.root.dataset.drawer);
    for (const kind of ['ticket','note']) {
      byId('empty-'+kind).onclick = () => actions.run(() => actions.create(kind));
    }
    document.addEventListener('click', event => {
      const menu = event.target.closest('.menu');
      closeMenus(event.target.closest('button') ? null : menu);
    });
    document.addEventListener('focusin', event => closeMenus(event.target.closest('.menu')));
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
          document.querySelector('dialog[open]')) return;
      const menu = document.querySelector('.menu[open]');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
        event.preventDefault();
      } else if (this.root.dataset.drawer && !store.view.connect) {
        this.toggle(this.root.dataset.drawer);
      }
    });
  }

  get overlay() {
    return this.narrow.matches || this.store.view.mode === 'overview';
  }

  toggle(side) {
    const {store, actions} = this;
    if (!side || (side === 'left' && store.view.mode === 'overview') ||
        (side === 'right' && !store.selection)) return;
    actions.run(() => actions.guard(() => {
      const closing = this.overlay ? this.root.dataset.drawer === side : !this.panes.state[side+'Collapsed'];
      if (closing && side === 'right') {
        if (store.view.mode === 'overview') return actions.select(null);
        if (!this.overlay && store.selection.type === 'proposal') return actions.leaveReview();
      }
      if (this.overlay) this.drawer(closing ? '' : side);
      else this.panes.toggle(side);
    }));
  }

  drawer(side) {
    const previous = this.root.dataset.drawer || '';
    if (side && !previous) this.returnTo = document.activeElement;
    this.root.dataset.drawer = side;
    byId('shade').hidden = !side;
    byId('graph-pane').inert = byId('overview').inert = !!side;
    if (this.overlay) {
      byId('toggle-left').setAttribute('aria-pressed',side === 'left');
      byId('toggle-right').setAttribute('aria-pressed',side === 'right');
    }
    if (previous === side) return;
    if (side) {
      byId(side === 'left' ? 'search' : 'close-detail').focus({preventScroll:true});
      if (side === 'left') {
        byId('navigator').querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
      }
    } else if (previous) {
      this.returnTo?.focus({preventScroll:true});
      this.returnTo = null;
    }
  }

  sync(reason) {
    const {view, selection} = this.store;
    const mode = view.mode;
    const changed = this.root.dataset.mode !== mode;
    this.root.dataset.mode = mode;
    this.root.classList.toggle('has-item',!!selection);
    byId('overview').hidden = mode !== 'overview';
    byId('graph-pane').hidden = mode === 'overview';
    // Reveal the destination before the index locates its selected row.
    byId('graph-stage').hidden = mode !== 'graph';
    byId('list-view').hidden = mode !== 'list';
    byId('toggle-right').disabled = !selection;
    for (const name of modes) byId(name+'-mode').setAttribute('aria-pressed',mode === name);

    const reveal = reason === 'selection' || reason === 'open' || reason === 'reopen';
    if (reveal) byId('inspector').scrollTop = byId('review').scrollTop = 0;
    if (changed || reason === 'resize') this.panes.apply();
    if (this.overlay) {
      const wasDocked = reason === 'resize' && mode !== 'overview' && !this.panes.state.rightCollapsed;
      const old = changed ? '' : this.root.dataset.drawer;
      this.drawer(reveal || wasDocked ? (selection ? 'right' : '') : old || '');
    } else {
      const wasReading = this.root.dataset.drawer === 'right';
      this.drawer('');
      if ((reveal || wasReading) && selection && this.panes.state.rightCollapsed) {
        this.panes.state.rightCollapsed = false;
        this.panes.apply();
      }
      if (!selection) byId('toggle-right').setAttribute('aria-pressed','false');
    }
  }
}

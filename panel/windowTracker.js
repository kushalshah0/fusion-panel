import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

// Windows this close make the panel or top bar more solid
export const DYNAMIC_OPACITY_DISTANCE = 20;

const TYPES = [
    Meta.WindowType.NORMAL, Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG, Meta.WindowType.UTILITY,
];

/**
 * Tells whether any window on the current workspace is within `margin` pixels
 * of a screen area. onChange(touching) runs once at start and on every change.
 */
export class WindowTracker {
    constructor(getRect, margin, onChange) {
        this._getRect = getRect;
        this._margin = margin;
        this._onChange = onChange;
        this._updateId = 0;
        this.touching = false;
    }

    start() {
        let queue = () => this._queueUpdate();
        let watch = win => win.connectObject(
            'position-changed', queue, 'size-changed', queue,
            'notify::minimized', queue, 'unmanaged', queue, this);

        this._windows = () => global.get_window_actors().map(a => a.meta_window).filter(w => w);
        this._windows().forEach(watch);
        global.display.connectObject(
            'window-created', (d, win) => {
                watch(win);
                queue();
            },
            'restacked', queue, this);
        global.workspace_manager.connectObject('active-workspace-changed', queue, this);

        this._update();
        this._onChange(this.touching);
    }

    _queueUpdate() {
        if (this._updateId)
            return;
        this._updateId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            this._updateId = 0;
            let before = this.touching;
            this._update();
            if (this.touching !== before)
                this._onChange(this.touching);
            return GLib.SOURCE_REMOVE;
        });
    }

    _update() {
        let r = this._getRect(), m = this._margin;
        let workspace = global.workspace_manager.get_active_workspace();
        this.touching = this._windows().some(w => {
            if (w.minimized || !TYPES.includes(w.get_window_type()) || !w.located_on_workspace(workspace))
                return false;
            let f = w.get_frame_rect();
            return f.x < r.x + r.width + m && f.x + f.width > r.x - m &&
                f.y < r.y + r.height + m && f.y + f.height > r.y - m;
        });
    }

    destroy() {
        if (this._updateId) {
            GLib.source_remove(this._updateId);
            this._updateId = 0;
        }
        this._windows?.().forEach(w => w.disconnectObject(this));
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
    }
}

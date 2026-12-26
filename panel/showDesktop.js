import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const CORNER_SIZE = 2;

/**
 * Minimises every window on the current workspace, and brings the same
 * windows back on the next toggle. Shared by the hot corner and the panel's
 * show desktop button, so either one can undo the other.
 */
export class DesktopToggle {
    constructor() {
        this._hidden = [];

        // Anything the user focuses in between ends the "desktop" state
        this._focusId = global.display.connect('notify::focus-window', () => {
            let win = global.display.focus_window;
            if (win && !this._hidden.includes(win) && win.get_window_type() === Meta.WindowType.NORMAL)
                this._hidden = [];
        });
    }

    // Is it out of sight only for the desktop to show?
    hides(win) {
        return this._hidden.includes(win);
    }

    _windows() {
        let workspace = global.workspace_manager.get_active_workspace();
        return workspace.list_windows().filter(w =>
            w.get_window_type() === Meta.WindowType.NORMAL &&
            !w.skip_taskbar && !w.minimized && w.showing_on_its_workspace());
    }

    toggle() {
        if (Main.overview.visible)
            Main.overview.hide();

        let alive = this._hidden.filter(w => w.get_compositor_private());
        if (alive.length > 0) {
            this._hidden = [];
            alive.forEach(w => w.unminimize());
            Main.activateWindow(alive[0]);
            return;
        }

        // Most recently used first, so the restore focuses the right one
        let windows = this._windows().sort((a, b) => b.get_user_time() - a.get_user_time());
        this._hidden = windows;
        windows.forEach(w => w.minimize());
    }

    destroy() {
        if (this._focusId) {
            global.display.disconnect(this._focusId);
            this._focusId = 0;
        }
        this._hidden = [];
    }
}

/**
 * Bottom-right hot corner that toggles the desktop.
 */
export class ShowDesktopCorner {
    constructor(toggle) {
        this._toggle = toggle;
    }

    enable() {
        let monitor = Main.layoutManager.primaryMonitor;
        this._actor = new Clutter.Actor({
            name: 'fusionShowDesktopCorner',
            reactive: true,
            x: monitor.x + monitor.width - CORNER_SIZE,
            y: monitor.y + monitor.height - CORNER_SIZE,
            width: CORNER_SIZE,
            height: CORNER_SIZE,
        });
        this._actor.connect('enter-event', () => {
            if (!Main.overview.visible)
                this._toggle.toggle();
            return Clutter.EVENT_PROPAGATE;
        });
        Main.layoutManager.addTopChrome(this._actor, { trackFullscreen: true });
    }

    disable() {
        if (this._actor) {
            Main.layoutManager.removeChrome(this._actor);
            this._actor.destroy();
            this._actor = null;
        }
    }
}

import St from 'gi://St';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { playGenie } from '../animations/genie.js';

/**
 * Windows pour into their app's icon in the dock when they are minimised, and
 * back out of it, with the genie effect in place of GNOME's own animation.
 * Windows that make way for "show desktop" keep GNOME's: they go all at once.
 */
export class MinimizeEffect {
    constructor(docks, desktopToggle) {
        this._docks = docks;
        this._desktopToggle = desktopToggle;
        this._minimized = new Set();
        this._effects = new Map();
    }

    enable() {
        global.get_window_actors().map(actor => actor.meta_window)
            .filter(win => win?.minimized && this._iconFor(win))
            .forEach(win => this._remember(win));
        global.window_manager.connectObject(
            'minimize', (wm, actor) => this._onMinimize(actor),
            'unminimize', (wm, actor) => this._onUnminimize(actor), this);

        // Keeps GNOME's own effect out of the way where ours plays
        let wm = Main.wm;
        let gnomes = wm._shouldAnimateActor;
        wm._shouldAnimateActor = (actor, types) =>
            !this._isOurs(actor.meta_window) && gnomes.call(wm, actor, types);
    }

    // Asked by GNOME while a window goes away (minimized is set) or comes back
    _isOurs(win) {
        if (!win)
            return false;
        return win.minimized
            ? !this._desktopToggle.hides(win) && !!this._iconFor(win)
            : this._minimized.has(win);
    }

    _iconFor(win) {
        if (win.get_window_type() !== Meta.WindowType.NORMAL || win.skip_taskbar)
            return null;
        let dock = this._docks.length === 1 ? this._docks[0]
            : this._docks.find(d => d.monitor.index === win.get_monitor());
        let button = dock?.appButtons.find(b => b.holds(win));
        return button ? { dock, button } : null;
    }

    _remember(win) {
        this._minimized.add(win);
        win.connectObject('unmanaged', () => this._forget(win), this);
    }

    _forget(win) {
        this._minimized.delete(win);
        win.disconnectObject(this);
    }

    _onMinimize(actor) {
        let win = actor.meta_window;
        if (!this._isOurs(win))
            return;
        this._remember(win);
        this._play(win, actor);
    }

    _onUnminimize(actor) {
        let win = actor.meta_window;
        if (!this._minimized.has(win))
            return;
        this._forget(win);
        // The real window is there already; it shows when its stand-in arrives
        if (this._play(win, actor, { restore: true, onDone: () => (actor.opacity = 255) }))
            actor.opacity = 0;
    }

    _play(win, actor, { restore = false, onDone } = {}) {
        this._effects.get(win)?.();
        let icon = this._iconFor(win);
        if (!icon || !St.Settings.get().enable_animations || !Main.wm._shouldAnimate())
            return false;

        this._effects.set(win, playGenie(actor, icon.dock.monitor,
            () => icon.dock.placeOf(icon.button), {
                restore,
                onDone: () => {
                    this._effects.delete(win);
                    onDone?.();
                },
            }));
        return true;
    }

    disable() {
        global.window_manager.disconnectObject(this);
        delete Main.wm._shouldAnimateActor;
        [...this._effects.values()].forEach(finish => finish());
        [...this._minimized].forEach(win => this._forget(win));
    }
}

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import { SwipeTracker } from 'resource:///org/gnome/shell/ui/swipeTracker.js';

const GAP = 40;

const isAttachedTo = (win, parent) => {
    for (let w = win; w; w = w.get_transient_for()) {
        if (w === parent)
            return true;
    }
    return false;
};

const isFull = win =>
    win.is_fullscreen() || win.get_maximized() === Meta.MaximizeFlags.BOTH;

/**
 * The screen as it looks with one of the windows on top. It only shows copies, so
 * nothing has to be raised, moved or drawn anew while the fingers move.
 */
class Page {
    constructor(win, monitor, isCurrent) {
        this.window = win;
        this._monitor = monitor;
        this._isCurrent = isCurrent;
        this.actor = new Clutter.Actor({
            width: monitor.width, height: monitor.height, clip_to_allocation: true,
        });
    }

    // Only once it is about to come into view
    fill() {
        if (this._bgManager)
            return;
        let background = new Meta.BackgroundGroup();
        this.actor.add_child(background);
        this._bgManager = new Background.BackgroundManager({
            container: background,
            monitorIndex: this._monitor.index,
            controlPosition: false,
        });
        this._stack().forEach(actor => this.actor.add_child(new Clutter.Clone({
            source: actor,
            x: actor.x - this._monitor.x,
            y: actor.y - this._monitor.y,
        })));
    }

    _stack() {
        let area = global.display.get_monitor_geometry(this._monitor.index);
        let actors = global.get_window_actors().filter(({ visible, meta_window: w }) => visible &&
            !w.is_override_redirect() && w.get_frame_rect().intersect(area)[0]);
        if (!this._isCurrent) {
            let layer = ({ meta_window: w }) => isAttachedTo(w, this.window) ? 1 : w.is_above() ? 2 : 0;
            // Keeps the order within a layer
            actors = [0, 1, 2].flatMap(l => actors.filter(a => layer(a) === l));
        }
        // Leaves out what is hidden behind a window that fills the screen
        return actors.filter(({ meta_window: w }, i) => !actors.slice(i + 1).some(
            ({ meta_window: above }) => isFull(above) &&
                above.get_frame_rect().contains_rect(w.get_frame_rect())));
    }

    destroy() {
        this._bgManager?.destroy();
        this._bgManager = null;
    }
}

/**
 * Three fingers left or right slide from one window to the next, as between
 * full-screen apps on a Mac. They are next to each other in the order of the dock,
 * which stays the same, so the way back is always the other way.
 *
 * GNOME's own swipe tracker does the counting: speed, snapping and changing one's mind.
 */
export class AppSwipes {
    constructor(settings, getAppButtons) {
        this._settings = settings;
        this._getAppButtons = getAppButtons;
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['swipe-sideways'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._stop();
    }

    _sync() {
        this._stop();
        if (this._settings.get('swipe-sideways') !== 'APPS')
            return;

        this._swipeTracker = new SwipeTracker(global.stage, Clutter.Orientation.HORIZONTAL,
            Shell.ActionMode.NORMAL, { allowDrag: false, allowScroll: false });
        // On a touchscreen it stays with the workspaces
        this._swipeTracker._touchGesture.connect('notify::enabled', gesture => {
            if (gesture.enabled)
                gesture.enabled = false;
        });
        this._swipeTracker._touchGesture.enabled = false;
        this._swipeTracker.connect('begin', () => this._begin());
        this._swipeTracker.connect('update', (tracker, progress) => this._moveTo(progress));
        this._swipeTracker.connect('end', (tracker, duration, progress) => this._end(duration, progress));

        // GNOME's workspaces would take the same swipe
        let workspaces = Main.wm._workspaceAnimation?._swipeTracker;
        let gesture = workspaces?._touchpadGesture;
        if (gesture) {
            let keepOff = () => {
                if (gesture.enabled)
                    gesture.enabled = false;
            };
            let id = gesture.connect('notify::enabled', keepOff);
            keepOff();
            this._giveBack = () => {
                gesture.disconnect(id);
                gesture.enabled = workspaces.enabled;
            };
        }
        Main.overview.connectObject('showing', () => {
            this._finish();
            // The fingers may still be down: that swipe is over
            this._swipeTracker.enabled = false;
            this._swipeTracker.enabled = true;
        }, this);
    }

    _stop() {
        this._finish();
        Main.overview.disconnectObject(this);
        this._giveBack?.();
        this._giveBack = null;
        this._swipeTracker?.destroy();
        this._swipeTracker = null;
    }

    _begin() {
        // Another swipe while the last one is still settling goes on from there
        if (this._strip)
            this._strip.remove_all_transitions();
        else if (!this._open())
            return;

        let progress = this._progress();
        this._swipeTracker.confirmSwipe(this._distance, this._pages.map((page, i) => i),
            progress, Math.round(progress));
        let near = Math.round(progress);
        this._pages.slice(Math.max(near - 1, 0), near + 2).forEach(page => page.fill());
    }

    _open() {
        let focus = global.display.focus_window;
        let monitor = Main.layoutManager.monitors[
            focus?.get_monitor() ?? Main.layoutManager.primaryIndex];
        let workspace = global.workspace_manager.get_active_workspace();
        let windows = this._getAppButtons().flatMap(button => button.cycleWindows).filter(w =>
            !w.minimized && w.get_monitor() === monitor.index && w.located_on_workspace(workspace) &&
            !w.get_transient_for());
        let current = windows.find(w => isAttachedTo(focus, w)) ??
            global.get_window_actors().map(a => a.meta_window).findLast(w => windows.includes(w));
        if (!current)
            return false;

        this._distance = monitor.width + GAP;
        this._pages = windows.map(w => new Page(w, monitor, w === current));
        this._strip = new Clutter.Actor();
        this._pages.forEach((page, i) => {
            page.actor.x = i * this._distance;
            this._strip.add_child(page.actor);
        });
        this._view = new St.Widget({
            style_class: 'workspace-animation',
            clip_to_allocation: true,
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
        });
        this._view.add_child(this._strip);
        this._moveTo(windows.indexOf(current));
        // Below the bars, which stay where they are
        Main.uiGroup.insert_child_above(this._view, global.window_group);
        Meta.disable_unredirect_for_display(global.display);
        return true;
    }

    _progress() {
        return -this._strip.translation_x / this._distance;
    }

    _moveTo(progress) {
        if (this._strip)
            this._strip.translation_x = -Math.round(progress * this._distance);
    }

    _end(duration, progress) {
        if (!this._strip)
            return;
        // Right away, so that the app is ready when it arrives
        let { window: win } = this._pages[progress];
        if (win.get_compositor_private() && !isAttachedTo(global.display.focus_window, win))
            Main.activateWindow(win);
        this._strip.ease({
            translation_x: -progress * this._distance,
            duration,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => this._finish(),
        });
    }

    _finish() {
        if (!this._strip)
            return;
        Meta.enable_unredirect_for_display(global.display);
        this._pages.forEach(page => page.destroy());
        this._strip.remove_all_transitions();
        this._view.destroy();
        this._strip = this._view = this._pages = null;
    }
}

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PointerWatcher from 'resource:///org/gnome/shell/ui/pointerWatcher.js';
import { isAnyMenuOpen } from './contextMenu.js';
import { WindowTracker } from './windowTracker.js';

const POINTER_POLL_MS = 50;
// Reaching the edge is enough; it need not be the very last pixel
const EDGE = 3;
// In a fullscreen app the pointer has to rest there, on the last pixel
const FULLSCREEN_PUSH_MS = 150;
const START_DELAY_MS = 2000;
const RECHECK_MS = 400;

/**
 * GNOME's shortcuts for the calendar and system menu do nothing while the panel
 * is out of sight: bring it back first. Returns a function that undoes this.
 */
export function revealForMenus(autoHide) {
    let toggleMenu = Main.panel._toggleMenu;
    Main.panel._toggleMenu = indicator =>
        autoHide.reveal(() => toggleMenu.call(Main.panel, indicator));
    return () => delete Main.panel._toggleMenu;
}

/**
 * Hides a panel, dock or top bar at the screen edge and slides it back over the
 * windows: always with 'auto-hide', and without it only while an app is
 * fullscreen, as macOS does.
 *
 * Follows dash-to-panel's rules otherwise: where the pointer really is decides, not hover
 * events, which go missing when the panel moves under a resting pointer.
 */
export class AutoHideManager {
    constructor(actor, settings, animator, { monitor, position, getRect }) {
        this._actor = actor;
        this._settings = settings;
        this._animator = animator;
        this._monitor = monitor;
        this._position = position;
        this._getRect = getRect;
        this._always = settings.get('auto-hide');

        this._hidden = false;
        this._hover = false;
        this._timers = {};
    }

    // Lets the owner add its own "keep visible" conditions (e.g. preview open)
    setHoldCheck(fn) {
        this._holdCheck = fn;
    }

    // Changing 'auto-hide' rebuilds the panel
    enable() {
        this._enabled = true;

        // Hide only while a window is in the way
        if (this._always && this._settings.get('auto-hide-mode') === 'WINDOWS') {
            this._tracker = new WindowTracker(this._getRect, 0, () => this._update());
            this._tracker.start();
        }

        Main.overview.connectObject(
            'showing', () => this._update(),
            'hiding', () => this._update(), this);
        global.display.connectObject('in-fullscreen-changed', () => {
            this._syncUnredirect();
            this._update();
        }, this);
        this._settingsId = this._settings.connect(
            'show-panel-on-overview', () => this._update());

        // Without this a visible panel stays behind windows that cover the screen
        this._visibleId = this._actor.connect('notify::visible', () => this._syncUnredirect());
        this._syncUnredirect();

        this._pointerWatch = PointerWatcher.getPointerWatcher()
            .addWatch(POINTER_POLL_MS, (x, y) => this._onPointerMoved(x, y));

        // Long enough to see the panel after login or a settings change. At login it
        // loads before there is anything to see
        this._starting = true;
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connectObject('startup-complete', () => this._startSoon(), this);
        else
            this._startSoon();
    }

    _startSoon() {
        this._setTimer('start', START_DELAY_MS, () => {
            this._starting = false;
            let [x, y] = global.get_pointer();
            this._hover = this._pointerInside(x, y);
            this._update();
        });
    }

    disable() {
        if (!this._enabled)
            return;
        this._enabled = false;

        Object.values(this._timers).forEach(id => GLib.source_remove(id));
        this._timers = {};
        this._tracker?.destroy();
        this._tracker = null;
        PointerWatcher.getPointerWatcher()._removeWatch(this._pointerWatch);
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        this._settings.disconnect(this._settingsId);
        this._actor.disconnect(this._visibleId);
        this._setUnredirect(true);
        this._actor.show();
    }

    // For things that need the panel in place, like the menus on it
    reveal(then) {
        if (this._hidden) {
            this._onShown = then;
            this._reveal();
        } else {
            then();
        }
    }

    get isHidden() {
        return this._hidden;
    }

    _setTimer(name, delay, callback) {
        this._clearTimer(name);
        this._timers[name] = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            delete this._timers[name];
            callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimer(name) {
        if (this._timers[name])
            GLib.source_remove(this._timers[name]);
        delete this._timers[name];
    }

    _syncUnredirect() {
        this._setUnredirect(!this._actor.visible || !(this._always || this._monitor.inFullscreen));
    }

    _setUnredirect(allowed) {
        if (allowed === !this._unredirectBlocked)
            return;
        this._unredirectBlocked = !allowed;
        if (allowed)
            Meta.enable_unredirect_for_display(global.display);
        else
            Meta.disable_unredirect_for_display(global.display);
    }

    // ---- Pointer ----

    _atEdge(x, y) {
        let m = this._monitor;
        let depth = m.inFullscreen ? 1 : EDGE;
        return x >= m.x && x < m.x + m.width && (this._position === 'BOTTOM'
            ? y >= m.y + m.height - depth && y < m.y + m.height
            : y >= m.y && y < m.y + depth);
    }

    // Over the panel, or between it and the screen edge. The dock's own actor
    // grows with its icons, its resting area doesn't
    _pointerInside(x, y) {
        let m = this._monitor, r = this._getRect();
        let [left] = this._actor.get_transformed_position();
        let { width, height } = this._actor;
        let inside = x >= left && x < left + width && (this._position === 'BOTTOM'
            ? y >= Math.min(r.y, m.y + m.height - height) && y < m.y + m.height
            : y >= m.y && y < Math.max(r.y + r.height, m.y + height));
        return inside || this._atEdge(x, y);
    }

    _onPointerMoved(x, y) {
        if (this._starting)
            return;

        if (this._hidden) {
            if (Main.overview.visible || !this._atEdge(x, y))
                this._clearTimer('push');
            else if (!this._monitor.inFullscreen)
                this._revealAtEdge();
            else if (!this._timers.push)
                this._setTimer('push', FULLSCREEN_PUSH_MS, () => this._revealAtEdge());
            return;
        }

        let hover = this._pointerInside(x, y);
        if (hover === this._hover)
            return;
        this._hover = hover;
        this._update(hover ? 0 : this._settings.get('auto-hide-delay'));
    }

    // Not while dragging something to the edge
    _revealAtEdge() {
        let [x, y, buttons] = global.get_pointer();
        if (!this._hidden || !this._atEdge(x, y) || buttons & Clutter.ModifierType.BUTTON1_MASK)
            return;
        this._hover = true;
        this._reveal();
    }

    // ---- State ----

    _shouldShow() {
        if (!this._always && (!this._monitor.inFullscreen || Main.overview.visibleTarget))
            return true;
        if (Main.overview.visibleTarget)
            return this._settings.get('show-panel-on-overview');
        if (this._hover || this._isHeld())
            return true;
        return !!this._tracker && !this._tracker.touching;
    }

    // A menu, preview or drag that belongs to the panel. Not all of them tell
    // when they end, so look again soon
    _isHeld() {
        let grab = global.stage.get_grab_actor();
        let source = grab?._sourceActor ?? grab;
        let held = !!Main.panel.menuManager.activeMenu || isAnyMenuOpen() ||
            !!this._holdCheck?.() || (!!source && this._actor.contains(source));
        if (held)
            this._setTimer('recheck', RECHECK_MS, () => this._update());
        return held;
    }

    _update(hideDelay = 0) {
        if (this._starting || !this._enabled)
            return;

        if (this._shouldShow())
            this._reveal();
        else if (!this._hidden && !this._timers.hide)
            this._setTimer('hide', hideDelay, () => {
                if (!this._shouldShow())
                    this._hide();
            });
    }

    _reveal() {
        this._clearTimer('hide');
        if (!this._hidden)
            return;
        this._hidden = false;
        this._animator.animateShow(this._actor, this._position, () => {
            this._settled();
            let then = this._onShown;
            this._onShown = null;
            if (then) {
                then();
                this._update();
            }
        });
    }

    _hide() {
        this._hidden = true;
        this._animator.animateHide(this._actor, this._position, () => this._settled());
    }

    // The clickable area is read from where the panel stands
    _settled() {
        if (this._enabled)
            Main.layoutManager._queueUpdateRegions();
    }
}

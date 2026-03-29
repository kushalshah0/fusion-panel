import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class AutoHideManager {
    constructor(panelActor, blurActor, settings, animator, monitorIndex = null) {
        this._panelActor = panelActor;
        this._blurActor = blurActor;
        this._settings = settings;
        this._animator = animator;
        this._monitorIndex = monitorIndex;

        this._isHidden = false;
        this._hideTimer = null;
        this._barrier = null;
        this._pressureBarrier = null;
        this._menuOpen = false;

        this._signals = [];
    }

    enable() {
        if (!this._settings.get('auto-hide'))
            return;

        // Hide after initial delay
        this._scheduleHide();

        // Show/hide on panel hover
        this._signals.push({
            source: this._panelActor,
            id: this._panelActor.connect('notify::hover', () => {
                if (this._panelActor.hover) {
                    this._cancelHideTimer();
                    this._showPanel();
                } else {
                    // Don't hide if a menu is open inside the panel
                    if (!this._menuOpen)
                        this._scheduleHide();
                }
            }),
        });

        // Track open menus so we don't hide while a popup is showing
        this._signals.push({
            source: this._panelActor,
            id: this._panelActor.connect('captured-event', (actor, event) => {
                if (event.type() === Clutter.EventType.BUTTON_PRESS)
                    this._menuOpen = true;
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        // When the stage is clicked outside the panel, allow hide again
        this._signals.push({
            source: global.stage,
            id: global.stage.connect('captured-event', (actor, event) => {
                if (event.type() === Clutter.EventType.BUTTON_PRESS) {
                    this._menuOpen = false;
                    if (!this._panelActor.hover)
                        this._scheduleHide();
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        // Show when overview opens (always connect, check setting inside)
        this._signals.push({
            source: Main.overview,
            id: Main.overview.connect('showing', () => {
                if (!this._settings.get('show-panel-on-overview'))
                    return;
                this._cancelHideTimer();
                this._showPanel();
            }),
        });

        this._signals.push({
            source: Main.overview,
            id: Main.overview.connect('hiding', () => {
                // Small delay so the window has time to map before we hide
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    if (!this._panelActor.hover && !this._menuOpen)
                        this._scheduleHide();
                    return GLib.SOURCE_REMOVE;
                });
            }),
        });

        // Fullscreen: hide immediately, restore when leaving fullscreen
        this._signals.push({
            source: global.display,
            id: global.display.connect('in-fullscreen-changed', () => {
                if (this._isMonitorFullscreen()) {
                    this._cancelHideTimer();
                    this._hidePanel();
                } else if (!this._panelActor.hover) {
                    this._scheduleHide();
                }
            }),
        });

        // Window focus changes — basis for intellihide-style hiding
        this._signals.push({
            source: global.display,
            id: global.display.connect('notify::focus-window', () => {
                this._onWindowChanged();
            }),
        });

        // Window geometry/stacking changes
        this._signals.push({
            source: global.window_manager,
            id: global.window_manager.connect('size-changed', () => {
                this._onWindowChanged();
            }),
        });

        this._signals.push({
            source: global.window_manager,
            id: global.window_manager.connect('map', (wm, actor) => {
                let win = actor.meta_window;
                // Only react to normal windows and dialogs, not transient popups
                if (win && (win.get_window_type() === Meta.WindowType.NORMAL ||
                    win.get_window_type() === Meta.WindowType.DIALOG)) {
                    this._cancelHideTimer();
                    this._scheduleHide();
                }
            }),
        });

        this._signals.push({
            source: global.window_manager,
            id: global.window_manager.connect('switch-workspace', () => {
                if (!this._panelActor.hover && !this._menuOpen)
                    this._scheduleHide();
            }),
        });

        // React to setting changes live without needing a full reload
        this._signals.push({
            source: null,
            id: this._settings.connect('auto-hide', () => {
                if (this._settings.get('auto-hide')) {
                    this._scheduleHide();
                    this._setupPressureBarrier();
                } else {
                    this._cancelHideTimer();
                    this._showPanel();
                    this._destroyPressureBarrier();
                }
            }),
        });

        this._signals.push({
            source: null,
            id: this._settings.connect('show-panel-on-overview', () => {
                if (Main.overview.visible && this._settings.get('show-panel-on-overview')) {
                    this._cancelHideTimer();
                    this._showPanel();
                } else if (!this._panelActor.hover) {
                    this._scheduleHide();
                }
            }),
        });

        ['panel-position', 'pressure-threshold'].forEach(key => {
            this._signals.push({
                source: null,
                id: this._settings.connect(key, () => {
                    if (this._settings.get('auto-hide'))
                        this._setupPressureBarrier();
                }),
            });
        });

        // Setup pressure barrier (hot edge to reveal panel)
        this._setupPressureBarrier();
    }

    // ---- Monitor helpers ----

    _getMonitor() {
        if (this._monitorIndex !== null)
            return Main.layoutManager.monitors[this._monitorIndex] || null;
        return Main.layoutManager.primaryMonitor;
    }

    _isMonitorFullscreen() {
        let idx = this._monitorIndex !== null
            ? this._monitorIndex
            : Main.layoutManager.primaryIndex;
        return global.display.get_monitor_in_fullscreen(idx);
    }

    // ---- Intellihide: check if focused window overlaps panel ----

    _focusedWindowOverlapsPanel() {
        let focusedWindow = global.display.focus_window;
        if (!focusedWindow)
            return false;

        // Only care about windows on this monitor
        let monitor = this._getMonitor();
        if (!monitor)
            return false;

        if (focusedWindow.get_monitor() !== (this._monitorIndex ?? Main.layoutManager.primaryIndex))
            return false;

        // Get window frame rect
        let rect = focusedWindow.get_frame_rect();
        let panelRect = this._panelActor.get_transformed_extents();

        // Check overlap
        return !(rect.x + rect.width <= panelRect.get_x() ||
            rect.x >= panelRect.get_x() + panelRect.get_width() ||
            rect.y + rect.height <= panelRect.get_y() ||
            rect.y >= panelRect.get_y() + panelRect.get_height());
    }

    _onWindowChanged() {
        if (!this._settings.get('auto-hide'))
            return;
        if (this._panelActor.hover || this._menuOpen)
            return;

        // Overview closing — schedule hide
        if (!Main.overview.visible)
            this._scheduleHide();
    }

    // ---- Pressure barrier ----

    _setupPressureBarrier() {
        this._destroyPressureBarrier();

        let threshold = this._settings.get('pressure-threshold');
        let monitor = this._getMonitor();
        let panelPosition = this._settings.get('panel-position');

        if (!monitor)
            return;

        this._pressureBarrier = new Meta.PressureBarrier(
            threshold,
            1000,
            Shell?.ActionMode?.NORMAL
        );

        this._pressureBarrier.connect('trigger', () => {
            this._cancelHideTimer();
            this._showPanel();
            this._scheduleHide();
        });

        let barrierY, directions;

        if (panelPosition === 'BOTTOM') {
            barrierY = monitor.y + monitor.height;
            directions = Meta.BarrierDirection.NEGATIVE_Y;
        } else {
            barrierY = monitor.y;
            directions = Meta.BarrierDirection.POSITIVE_Y;
        }

        try {
            this._barrier = new Meta.Barrier({
                display: global.display,
                x1: monitor.x,
                x2: monitor.x + monitor.width,
                y1: barrierY,
                y2: barrierY,
                directions: directions,
            });

            this._pressureBarrier.addBarrier(this._barrier);
        } catch (e) {
            log(`[Fusion Panel] Barrier creation failed: ${e.message}`);
        }
    }

    _destroyPressureBarrier() {
        if (this._pressureBarrier) {
            if (this._barrier) {
                this._pressureBarrier.removeBarrier(this._barrier);
                this._barrier.destroy();
                this._barrier = null;
            }
            this._pressureBarrier.destroy();
            this._pressureBarrier = null;
        }
    }

    // ---- Show / Hide ----

    _showPanel() {
        // Already visible — nothing to do
        if (!this._isHidden && this._panelActor.visible)
            return;

        this._isHidden = false;
        let panelPosition = this._settings.get('panel-position');

        this._panelActor.show();
        if (this._blurActor)
            this._blurActor.show();

        if (this._animator) {
            this._animator.animateShow(this._panelActor, panelPosition);
            if (this._blurActor)
                this._animator.animateShow(this._blurActor, panelPosition);
        }

        Main.layoutManager._updateHotCorners();
    }

    _hidePanel() {
        // Already hidden — nothing to do
        if (this._isHidden)
            return;

        this._isHidden = true;
        let panelPosition = this._settings.get('panel-position');

        if (this._animator) {
            this._animator.animateHide(this._panelActor, panelPosition, () => {
                this._panelActor.hide();
            });
            if (this._blurActor) {
                this._blurActor.hide();  // hide immediately, don't wait for animation
            }
        } else {
            this._panelActor.hide();
            if (this._blurActor)
                this._blurActor.hide();
        }
    }

    // ---- Timer ----

    _scheduleHide() {
        this._cancelHideTimer();

        if (!this._settings.get('auto-hide'))
            return;

        // Hide immediately in fullscreen
        if (this._isMonitorFullscreen()) {
            this._hidePanel();
            return;
        }

        let delay = this._settings.get('auto-hide-delay');

        this._hideTimer = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            delay,
            () => {
                this._hideTimer = null;

                // Don't hide while hovering
                if (this._panelActor.hover)
                    return GLib.SOURCE_REMOVE;

                // Don't hide while a menu is open
                if (this._menuOpen)
                    return GLib.SOURCE_REMOVE;

                // Don't hide if overview is visible and setting says to show
                if (Main.overview.visible && this._settings.get('show-panel-on-overview'))
                    return GLib.SOURCE_REMOVE;

                // Hide immediately if fullscreen kicked in during the delay
                if (this._isMonitorFullscreen()) {
                    this._hidePanel();
                    return GLib.SOURCE_REMOVE;
                }

                this._hidePanel();
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    _cancelHideTimer() {
        if (this._hideTimer) {
            GLib.source_remove(this._hideTimer);
            this._hideTimer = null;
        }
    }

    // ---- Public ----

    get isHidden() {
        return this._isHidden;
    }

    disable() {
        this._cancelHideTimer();
        this._destroyPressureBarrier();

        this._signals.forEach(({ source, id }) => {
            try {
                if (source)
                    source.disconnect(id);
                else
                    this._settings.disconnect(id);
            } catch (e) {
            }
        });
        this._signals = [];

        this._menuOpen = false;
        this._isHidden = false;

        this._panelActor?.show();
        this._blurActor?.show();

        // Restore hot corners now that panel is back
        Main.layoutManager._updateHotCorners();
    }
}
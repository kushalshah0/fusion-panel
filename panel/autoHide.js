import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PointerWatcher from 'resource:///org/gnome/shell/ui/pointerWatcher.js';
import { isAnyMenuOpen } from './contextMenu.js';

const POINTER_POLL_MS = 200;

export class AutoHideManager {
    constructor(panelActor, blurActor, settings, animator, monitorIndex = null, options = {}) {
        this._panelActor = panelActor;
        this._fixedPosition = options.position ?? null;
        this._blurActor = blurActor;
        this._settings = settings;
        this._animator = animator;
        this._monitorIndex = monitorIndex;

        this._isHidden = false;
        this._hideTimer = null;
        this._barrier = null;
        this._pressureBarrier = null;
        this._pointerWatch = null;

        this._signals = [];
    }

    enable() {
        if (!this._settings.get('auto-hide'))
            return;

        this._scheduleHide();

        // GNOME re-shows fullscreen-tracked chrome whenever focus or stacking
        // changes (e.g. switching apps); keep a hidden panel hidden
        this._signals.push({
            source: this._panelActor,
            id: this._panelActor.connect('notify::visible', () => {
                if (this._isHidden && this._panelActor.visible)
                    this._panelActor.hide();
            }),
        });

        this._signals.push({
            source: this._panelActor,
            id: this._panelActor.connect('notify::hover', () => {
                if (this._panelActor.hover) {
                    this._cancelHideTimer();
                    this._showPanel();
                } else {
                    this._scheduleHide();
                }
            }),
        });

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
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    if (!this._panelActor.hover)
                        this._scheduleHide();
                    return GLib.SOURCE_REMOVE;
                });
            }),
        });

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

        this._signals.push({
            source: global.window_manager,
            id: global.window_manager.connect('map', (wm, actor) => {
                let win = actor.meta_window;
                if (win && (win.get_window_type() === Meta.WindowType.NORMAL ||
                    win.get_window_type() === Meta.WindowType.DIALOG)) {
                    if (!this._panelActor.hover)
                        this._scheduleHide();
                }
            }),
        });

        this._signals.push({
            source: null,
            id: this._settings.connect('auto-hide', () => {
                if (this._settings.get('auto-hide')) {
                    this._scheduleHide();
                    this._setupRevealMechanism();
                } else {
                    this._cancelHideTimer();
                    this._showPanel();
                    this._destroyRevealMechanism();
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
                        this._setupRevealMechanism();
                }),
            });
        });

        this._setupRevealMechanism();
    }

    // The dock is always at the bottom, whatever the classic panel position is
    _getPosition() {
        return this._fixedPosition ?? this._settings.get('panel-position');
    }

    get isHidden() {
        return this._isHidden;
    }

    disable() {
        this._cancelHideTimer();
        this._destroyRevealMechanism();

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

        this._isHidden = false;
        this._panelActor?.show();
        this._blurActor?.show();

        Main.layoutManager._updateHotCorners();
    }

    // Panel menus (quick settings, calendar), app menus or a window preview
    _hasOpenPopup() {
        let m = Main.panel.menuManager.activeMenu;
        return (m !== null && m !== undefined) || isAnyMenuOpen() ||
            !!this._extraPopupCheck?.();
    }

    // Lets the owner add its own "keep visible" conditions (e.g. preview open)
    setPopupCheck(fn) {
        this._extraPopupCheck = fn;
    }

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

    _setupRevealMechanism() {
        this._destroyRevealMechanism();

        let monitor = this._getMonitor();
        let panelPosition = this._getPosition();

        if (!monitor)
            return;

        if (global.display.supports_extended_barriers?.()) {
            let threshold = this._settings.get('pressure-threshold');

            try {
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

                let barrierY = panelPosition === 'BOTTOM'
                    ? monitor.y + monitor.height
                    : monitor.y;

                let directions = panelPosition === 'BOTTOM'
                    ? Meta.BarrierDirection.NEGATIVE_Y
                    : Meta.BarrierDirection.POSITIVE_Y;

                this._barrier = new Meta.Barrier({
                    display: global.display,
                    x1: monitor.x + 1,
                    x2: monitor.x + monitor.width - 1,
                    y1: barrierY,
                    y2: barrierY,
                    directions: directions,
                });

                this._pressureBarrier.addBarrier(this._barrier);
            } catch (e) {
                log(`[Fusion Panel] Barrier failed: ${e.message}`);
            }
        }

        // Always add pointer watcher — reliable on both X11 and Wayland
        this._pointerWatch = PointerWatcher.getPointerWatcher()
            .addWatch(POINTER_POLL_MS, (x, y) => this._onPointerMove(x, y, monitor, panelPosition));
    }

    _destroyRevealMechanism() {
        if (this._pressureBarrier) {
            if (this._barrier) {
                this._pressureBarrier.removeBarrier(this._barrier);
                this._barrier.destroy();
                this._barrier = null;
            }
            this._pressureBarrier.destroy();
            this._pressureBarrier = null;
        }

        if (this._pointerWatch) {
            PointerWatcher.getPointerWatcher()._removeWatch(this._pointerWatch);
            this._pointerWatch = null;
        }
    }

    _onPointerMove(x, y, monitor, panelPosition) {
        if (!this._isHidden || Main.overview.visible)
            return;

        let atEdge = panelPosition === 'BOTTOM'
            ? y >= monitor.y + monitor.height - 1
            : y <= monitor.y + 1;

        let inXRange = x >= monitor.x && x <= monitor.x + monitor.width;

        if (atEdge && inXRange) {
            this._cancelHideTimer();
            this._showPanel();
            this._scheduleHide();
        }
    }

    _showPanel() {
        if (!this._isHidden && this._panelActor.visible)
            return;

        this._isHidden = false;
        let panelPosition = this._getPosition();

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
        if (this._isHidden)
            return;

        this._isHidden = true;
        let panelPosition = this._getPosition();

        if (this._animator) {
            this._animator.animateHide(this._panelActor, panelPosition, () => {
                this._panelActor.hide();
            });
        } else {
            this._panelActor.hide();
        }

        if (this._blurActor)
            this._blurActor.hide();
    }

    _scheduleHide() {
        this._cancelHideTimer();

        if (!this._settings.get('auto-hide'))
            return;

        if (this._isMonitorFullscreen()) {
            this._hidePanel();
            return;
        }

        let delay = this._settings.get('auto-hide-delay');

        this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._hideTimer = null;

            if (this._panelActor.hover)
                return GLib.SOURCE_REMOVE;

            if (this._hasOpenPopup()) {
                // Menu is open, recheck after it closes
                this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    this._hideTimer = null;
                    this._scheduleHide();
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            }

            if (Main.overview.visible && this._settings.get('show-panel-on-overview'))
                return GLib.SOURCE_REMOVE;

            this._hidePanel();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelHideTimer() {
        if (this._hideTimer) {
            GLib.source_remove(this._hideTimer);
            this._hideTimer = null;
        }
    }
}
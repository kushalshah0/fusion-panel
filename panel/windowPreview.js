import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { themeClass } from '../utils/theme.js';

// Same distance as GNOME's menus
const GAP = 6;
// The preview closes once the pointer has been away this many checks
const POINTER_CHECK_MS = 100;
const CHECKS_UNTIL_CLOSE = 3;
const PEEK_DELAY_MS = 500;
const PEEK_FADE_MS = 200;
const PEEK_OPACITY = 40;

const WindowThumbnail = GObject.registerClass(
class WindowThumbnail extends St.Button {
    _init(metaWindow, previewWidth, previewHeight, onActivated, app = null) {
        super._init({
            style_class: 'fusion-preview-thumbnail',
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO,
        });

        this._metaWindow = metaWindow;

        let box = new St.BoxLayout({
            vertical: true,
            style_class: 'fusion-preview-thumb-box',
        });

        // Title row
        let titleBar = new St.BoxLayout({
            style_class: 'fusion-preview-title-bar',
            x_expand: true,
        });

        let title = new St.Label({
            style_class: 'fusion-preview-title',
            text: metaWindow.get_title() || 'Untitled',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        title.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);

        let closeButton = new St.Button({
            style_class: 'fusion-preview-close',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 12,
            }),
        });
        closeButton.connect('clicked', () => {
            metaWindow.delete(global.get_current_time());
        });

        if (app) {
            titleBar.add_child(new St.Icon({
                gicon: app.get_icon(),
                icon_size: 16,
                style_class: 'fusion-preview-app-icon',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        titleBar.add_child(title);
        titleBar.add_child(closeButton);
        box.add_child(titleBar);

        // Live window clone. The thumbnail is only as big as the window, and
        // the title is cut to its width (dash-to-panel style)
        let windowActor = metaWindow.get_compositor_private();
        let [thumbWidth, thumbHeight] = [previewWidth, previewHeight];
        let clone = null;
        if (windowActor) {
            let [winWidth, winHeight] = windowActor.get_size();
            let scale = Math.min(previewWidth / winWidth, previewHeight / winHeight, 1.0);
            thumbWidth = Math.max(Math.round(winWidth * scale), 80);
            thumbHeight = Math.round(winHeight * scale);
            clone = new Clutter.Clone({
                source: windowActor,
                width: Math.round(winWidth * scale),
                height: thumbHeight,
                x: Math.round((thumbWidth - winWidth * scale) / 2),
            });
        }
        let cloneContainer = new St.Widget({
            style_class: 'fusion-preview-clone-container',
            width: thumbWidth,
            height: thumbHeight,
        });
        if (clone)
            cloneContainer.add_child(clone);
        titleBar.width = thumbWidth;

        box.add_child(cloneContainer);
        this.set_child(box);

        if (metaWindow.minimized)
            this.add_style_class_name('minimized');

        this.connect('clicked', (actor, button) => {
            if (button === Clutter.BUTTON_MIDDLE) {
                metaWindow.delete(global.get_current_time());
                return;
            }
            Main.activateWindow(metaWindow);
            onActivated?.();
        });
    }

    getWindow() {
        return this._metaWindow;
    }
});


export class WindowPreviewManager {
    constructor(settings, animator) {
        this._settings = settings;
        this._animator = animator;
        this._previewPopup = null;
        this._showTimer = null;
        this._watchId = 0;
        this._currentApp = null;
        this._windowsChangedId = 0;
    }

    get isOpen() {
        return !!this._previewPopup;
    }

    // Called when hovering over an app icon
    showPreview(app, sourceActor, { immediate = false } = {}) {
        if (!this._settings.get('show-window-previews') && !immediate) return;

        let windows = app.get_windows().filter(w => !w.skip_taskbar);
        if (windows.length === 0) return;

        this._cancelShowTimer();

        // Moving between icons while a preview is open switches instantly
        let delay = immediate || this._previewPopup ? 0 : this._settings.get('preview-delay');

        this._showTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._showTimer = null;
            if (!immediate && !sourceActor.hover)
                return GLib.SOURCE_REMOVE;
            this._createPreview(app, sourceActor);
            return GLib.SOURCE_REMOVE;
        });
    }

    _createPreview(app, sourceActor) {
        this._destroyPopup();

        let windows = app.get_windows().filter(w => !w.skip_taskbar);
        if (windows.length === 0) return;

        let previewWidth = this._settings.get('preview-width');
        let previewHeight = this._settings.get('preview-height');

        let desktopStyle = this._settings.get('layout-mode') === 'PANEL' &&
            this._settings.get('panel-style') === 'DESKTOP';
        this._previewPopup = new St.BoxLayout({
            style_class: `fusion-preview-popup ${themeClass()}${desktopStyle ? ' fusion-desktop-style' : ''}`,
            vertical: false,
            reactive: true,
            track_hover: true,
            opacity: 0,
        });

        windows.forEach(win => {
            let thumbnail = new WindowThumbnail(
                win, previewWidth, previewHeight, () => this.hidePreview(), app);
            thumbnail.connect('notify::hover', () => {
                this._endPeek();
                if (thumbnail.hover && this._settings?.get('preview-peek'))
                    this._queuePeek(win);
            });
            this._previewPopup.add_child(thumbnail);
        });

        Main.layoutManager.addTopChrome(this._previewPopup);
        sourceActor.hideTooltip?.();
        this._sourceActor = sourceActor;
        this._currentApp = app;

        // Drop closed windows from the preview, and close it with the last one
        this._windowsChangedId = app.connect('windows-changed', () => {
            let open = app.get_windows();
            if (open.length === 0) {
                this.hidePreview();
                return;
            }
            let closed = this._previewPopup.get_children().filter(t => !open.includes(t.getWindow()));
            if (closed.length > 0) {
                this._endPeek();
                closed.forEach(t => t.destroy());
                this._position(sourceActor);
            }
        });

        // Position once the popup has a size
        this._cancelPlacing();
        this._placeId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._placeId = 0;
            if (!this._previewPopup)
                return GLib.SOURCE_REMOVE;
            this._position(sourceActor);
            this._watchPointer();
            this._animator?.animatePreviewShow(this._previewPopup, this._isTop());
            if (!this._animator)
                this._previewPopup.opacity = 255;
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelPlacing() {
        if (this._placeId)
            GLib.source_remove(this._placeId);
        this._placeId = 0;
    }

    _isTop() {
        return this._settings.get('layout-mode') !== 'DOCK' &&
            this._settings.get('panel-position') === 'TOP';
    }

    _position(sourceActor) {
        let [sourceX, sourceY] = sourceActor.get_transformed_position();
        let [sourceW, sourceH] = sourceActor.get_transformed_size();
        let popupWidth = this._previewPopup.width;
        let popupHeight = this._previewPopup.height;
        let monitor = Main.layoutManager.findMonitorForActor(sourceActor) ??
            Main.layoutManager.primaryMonitor;

        let x = sourceX + (sourceW - popupWidth) / 2;
        let y = this._isTop()
            ? sourceY + sourceH + GAP
            // Clear of the icon at its largest, like the dock's name labels
            : sourceY - (sourceActor.magnifiedRise ?? 0) - popupHeight - GAP;

        x = Math.max(monitor.x + 6, Math.min(x, monitor.x + monitor.width - popupWidth - 6));
        y = Math.max(monitor.y + 6, Math.min(y, monitor.y + monitor.height - popupHeight - 6));

        this._previewPopup.set_position(Math.round(x), Math.round(y));
        this._previewPopup.set_pivot_point(
            Math.min(Math.max((sourceX + sourceW / 2 - x) / popupWidth, 0), 1),
            this._isTop() ? 0 : 1);
    }

    // The pointer left the icon: don't open a preview that is still waiting
    cancelShow() {
        this._cancelShowTimer();
    }

    // Closes the preview when the pointer leaves the icon and the preview.
    // Reads the real pointer position: hover events can go missing when the
    // pointer moves from the preview onto a window
    _watchPointer() {
        this._stopWatching();
        let entered = false, away = 0;
        this._watchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POINTER_CHECK_MS, () => {
            let [x, y] = global.get_pointer();
            if (this._contains(this._previewPopup, x, y) || this._contains(this._sourceActor, x, y) ||
                this._pointerInGap(x, y)) {
                entered = true;
                away = 0;
            } else if (entered && ++away >= CHECKS_UNTIL_CLOSE) {
                this._watchId = 0;
                this.hidePreview();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopWatching() {
        if (this._watchId)
            GLib.source_remove(this._watchId);
        this._watchId = 0;
    }

    _contains(actor, px, py) {
        if (!actor?.get_stage())
            return false;
        let [x, y] = actor.get_transformed_position();
        let [w, h] = actor.get_transformed_size();
        return px >= x && px < x + w && py >= y && py < y + h;
    }

    // In the space between the icon and its preview
    _pointerInGap(px, py) {
        if (!this._sourceActor?.get_stage())
            return false;
        let { x, y, width, height } = this._previewPopup;
        let [, iconY] = this._sourceActor.get_transformed_position();
        let [from, to] = this._isTop()
            ? [iconY + this._sourceActor.height, y] : [y + height, iconY];
        return px >= x && px < x + width && py >= from - 1 && py <= to + 1;
    }

    hidePreview() {
        this._cancelShowTimer();

        if (!this._previewPopup)
            return;

        let popup = this._previewPopup;
        this._detach();

        if (this._animator) {
            this._animator.animatePreviewHide(popup, () => this._destroyActor(popup));
        } else {
            this._destroyActor(popup);
        }
    }

    // Peek: show the hovered window at its real place and fade the others
    _queuePeek(win) {
        this._peekTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PEEK_DELAY_MS, () => {
            this._peekTimer = 0;
            this._startPeek(win);
            return GLib.SOURCE_REMOVE;
        });
    }

    _startPeek(win) {
        let source = win.get_compositor_private();
        if (!source)
            return;

        // A clone also works for minimized windows and other workspaces
        this._peekClone = new Clutter.Clone({
            name: 'fusionPeek', source, opacity: 0,
            x: source.x, y: source.y, width: source.width, height: source.height,
        });
        Main.uiGroup.insert_child_above(this._peekClone, global.window_group);
        this._peekClone.ease({ opacity: 255, duration: PEEK_FADE_MS });

        this._peekFaded = global.get_window_actors().filter(a => a.visible &&
            a.meta_window.get_window_type() !== Meta.WindowType.DESKTOP);
        this._peekFaded.forEach(a => {
            a._fusionOpacity ??= a.opacity;
            a.ease({ opacity: PEEK_OPACITY, duration: PEEK_FADE_MS });
        });
    }

    _endPeek() {
        if (this._peekTimer) {
            GLib.source_remove(this._peekTimer);
            this._peekTimer = 0;
        }

        this._peekClone?.destroy();
        this._peekClone = null;

        let alive = new Set(global.get_window_actors());
        this._peekFaded?.filter(a => alive.has(a)).forEach(a => a.ease({
            opacity: a._fusionOpacity,
            duration: PEEK_FADE_MS,
            onComplete: () => delete a._fusionOpacity,
        }));
        this._peekFaded = null;
    }

    _detach() {
        this._stopWatching();
        this._endPeek();
        if (this._windowsChangedId && this._currentApp) {
            this._currentApp.disconnect(this._windowsChangedId);
        }
        this._windowsChangedId = 0;
        this._previewPopup = null;
        this._currentApp = null;
        this._sourceActor = null;
    }

    _destroyActor(popup) {
        if (popup.get_parent())
            Main.layoutManager.removeChrome(popup);
        popup.destroy();
    }

    _destroyPopup() {
        if (this._previewPopup) {
            let popup = this._previewPopup;
            this._detach();
            this._destroyActor(popup);
        }
    }

    _cancelShowTimer() {
        if (this._showTimer) {
            GLib.source_remove(this._showTimer);
            this._showTimer = null;
        }
    }

    destroy() {
        this._cancelShowTimer();
        this._cancelPlacing();
        this._destroyPopup();
        this._settings = null;
        this._animator = null;
    }
}

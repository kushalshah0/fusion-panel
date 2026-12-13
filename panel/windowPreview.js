import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { themeClass } from '../utils/theme.js';

const GAP = 10;

const WindowThumbnail = GObject.registerClass(
class WindowThumbnail extends St.Button {
    _init(metaWindow, previewWidth, previewHeight, onActivated, app = null) {
        super._init({
            style_class: 'fusion-preview-thumbnail',
            reactive: true,
            can_focus: true,
            track_hover: true,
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

        this.connect('clicked', () => {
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
        this._hideTimer = null;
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

        this._cancelTimers();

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
            this._previewPopup.add_child(new WindowThumbnail(
                win, previewWidth, previewHeight, () => this.hidePreview(), app));
        });

        this._previewPopup.connect('notify::hover', () => {
            if (this._previewPopup?.hover)
                this._cancelHideTimer();
            else
                this._scheduleHide();
        });

        Main.layoutManager.addTopChrome(this._previewPopup);
        sourceActor.hideTooltip?.();
        this._sourceActor = sourceActor;
        this._currentApp = app;

        // Close the preview if the app's windows change under it
        this._windowsChangedId = app.connect('windows-changed', () => {
            if (app.get_windows().length === 0)
                this.hidePreview();
        });

        // Position once the popup has a size
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (!this._previewPopup) return GLib.SOURCE_REMOVE;
            this._position(sourceActor);
            this._animator?.animatePreviewShow(this._previewPopup, this._isTop());
            if (!this._animator)
                this._previewPopup.opacity = 255;
            return GLib.SOURCE_REMOVE;
        });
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
            : sourceY - popupHeight - GAP;

        x = Math.max(monitor.x + 6, Math.min(x, monitor.x + monitor.width - popupWidth - 6));
        y = Math.max(monitor.y + 6, Math.min(y, monitor.y + monitor.height - popupHeight - 6));

        this._previewPopup.set_position(Math.round(x), Math.round(y));
        this._previewPopup.set_pivot_point(
            Math.min(Math.max((sourceX + sourceW / 2 - x) / popupWidth, 0), 1),
            this._isTop() ? 0 : 1);
    }

    scheduleHide() {
        this._scheduleHide();
    }

    _scheduleHide() {
        this._cancelTimers();

        this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._hideTimer = null;

            if (this._previewPopup?.hover || this._sourceActor?.hover)
                return GLib.SOURCE_REMOVE;

            this.hidePreview();
            return GLib.SOURCE_REMOVE;
        });
    }

    hidePreview() {
        this._cancelTimers();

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

    _detach() {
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

    _cancelTimers() {
        this._cancelShowTimer();
        this._cancelHideTimer();
    }

    _cancelShowTimer() {
        if (this._showTimer) {
            GLib.source_remove(this._showTimer);
            this._showTimer = null;
        }
    }

    _cancelHideTimer() {
        if (this._hideTimer) {
            GLib.source_remove(this._hideTimer);
            this._hideTimer = null;
        }
    }

    destroy() {
        this._cancelTimers();
        this._destroyPopup();
        this._settings = null;
        this._animator = null;
    }
}

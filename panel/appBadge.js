import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';

// Badge counts and progress from the Unity LauncherEntry D-Bus API
// (count, urgent, progress)
const EMPTY = { count: 0, urgent: false, progress: 0, progressVisible: false };
export class BadgeManager {
    constructor(settings) {
        this._settings = settings;
        this._badges = new Map();   // appId -> { count, urgent, progress, progressVisible }
        this._listeners = new Map(); // appId -> Set(callback)
        this._widgets = new Map();   // widget -> { appId, callback }

        this._setupDBusListener();
    }

    _setupDBusListener() {
        try {
            this._busWatchId = Gio.DBus.session.signal_subscribe(
                null,
                'com.canonical.Unity.LauncherEntry',
                'Update',
                null,
                null,
                Gio.DBusSignalFlags.NONE,
                this._onUnityUpdate.bind(this)
            );
        } catch (e) {
            console.warn(`[Fusion Panel] Badge DBus setup failed: ${e.message}`);
        }

    }

    _onUnityUpdate(connection, sender, path, iface, signal, params) {
        try {
            let [appUri, properties] = params.deep_unpack();
            let appId = appUri.replace('application://', '');
            let badge = { ...(this._badges.get(appId) ?? EMPTY) };

            if ('count' in properties)
                badge.count = Number(properties['count'].deep_unpack());
            if ('count-visible' in properties && !properties['count-visible'].deep_unpack())
                badge.count = 0;
            if ('urgent' in properties)
                badge.urgent = properties['urgent'].deep_unpack();
            if ('progress' in properties)
                badge.progress = Math.min(Math.max(Number(properties['progress'].deep_unpack()), 0), 1);
            if ('progress-visible' in properties)
                badge.progressVisible = !!properties['progress-visible'].deep_unpack();

            this._set(appId, badge);
        } catch (e) {
            // Not all apps send well-formed updates
        }
    }

    _set(appId, badge) {
        if (badge.count > 0 || badge.urgent || badge.progressVisible)
            this._badges.set(appId, badge);
        else
            this._badges.delete(appId);

        let data = this._badges.get(appId) ?? null;
        this._listeners.get(appId)?.forEach(cb => cb(data));
    }

    getBadge(appId) {
        return this._badges.get(appId) || null;
    }

    // Clears the count and urgency; progress belongs to the app's work
    clearBadge(appId) {
        let badge = this._badges.get(appId);
        if (badge)
            this._set(appId, { ...badge, count: 0, urgent: false });
    }

    // Create a badge label; every taskbar (one per monitor) gets its own
    createBadgeWidget(appId) {
        let widget = new St.Label({
            style_class: 'fusion-app-badge',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
        });

        let update = data => {
            if (data && data.count > 0) {
                widget.set_text(data.count > 99 ? '99+' : `${data.count}`);
                widget.show();
            } else {
                widget.hide();
            }

            if (data?.urgent)
                widget.add_style_class_name('urgent');
            else
                widget.remove_style_class_name('urgent');
        };
        update(this.getBadge(appId));

        this._listen(widget, appId, update);
        return widget;
    }

    // Thin bar under the icon that fills with the app's reported progress
    createProgressWidget(appId, width) {
        let widget = new St.Widget({
            style_class: 'fusion-app-progress',
            width,
            visible: false,
        });
        let fill = new St.Widget({ style_class: 'fusion-app-progress-fill' });
        widget.add_child(fill);

        let update = data => {
            let visible = !!data?.progressVisible;
            widget.visible = visible;
            if (visible)
                fill.set_size(Math.max(Math.round(width * data.progress), 0), widget.height || 4);
        };
        widget.connect('notify::height', () => update(this.getBadge(appId)));
        update(this.getBadge(appId));

        this._listen(widget, appId, update);
        return widget;
    }

    _listen(widget, appId, callback) {
        if (!this._listeners.has(appId))
            this._listeners.set(appId, new Set());
        this._listeners.get(appId).add(callback);
        this._widgets.set(widget, { appId, callback });
    }

    releaseBadgeWidget(widget) {
        let entry = this._widgets.get(widget);
        if (!entry)
            return;

        this._listeners.get(entry.appId)?.delete(entry.callback);
        this._widgets.delete(widget);
    }

    destroy() {
        try {
            if (this._busWatchId) {
                Gio.DBus.session.signal_unsubscribe(this._busWatchId);
                this._busWatchId = null;
            }
        } catch (e) {}

        this._badges.clear();
        this._listeners.clear();
        this._widgets.clear();
    }
}

import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { FusionMenu } from './contextMenu.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';

function unpack(variant) {
    return variant ? variant.deep_unpack() : null;
}

// One MPRIS player on the session bus
class Player {
    constructor(busName, onChanged) {
        this.busName = busName;
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this.lastChange = 0;

        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE, null,
            busName, MPRIS_PATH, 'org.mpris.MediaPlayer2', this._cancellable,
            (o, res) => {
                try {
                    this._root = Gio.DBusProxy.new_for_bus_finish(res);
                    this._changed();
                } catch (e) {}
            });

        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE, null,
            busName, MPRIS_PATH, 'org.mpris.MediaPlayer2.Player', this._cancellable,
            (o, res) => {
                try {
                    this._player = Gio.DBusProxy.new_for_bus_finish(res);
                    this._propsId = this._player.connect('g-properties-changed', () => this._changed());
                    this._changed();
                } catch (e) {}
            });
    }

    _changed() {
        this.lastChange = GLib.get_monotonic_time();
        this._onChanged(this);
    }

    _prop(name) {
        return unpack(this._player?.get_cached_property(name));
    }

    _metadata() {
        let meta = this._prop('Metadata') ?? {};
        let get = key => unpack(meta[key]);
        return { get };
    }

    get ready() {
        return !!this._player && this.title !== '';
    }

    get status() {
        return this._prop('PlaybackStatus') ?? 'Stopped';
    }

    get playing() {
        return this.status === 'Playing';
    }

    get title() {
        let meta = this._metadata();
        let title = meta.get('xesam:title');
        if (typeof title === 'string' && title)
            return title;

        // Untagged media has no title: MPRIS says to show the file name
        let url = meta.get('xesam:url');
        if (typeof url !== 'string' || !url)
            return '';
        let path = GLib.uri_unescape_string(url, null) ?? url;
        return GLib.path_get_basename(path.replace(/[?#].*$/, '')).replace(/\.[^.]+$/, '');
    }

    get artist() {
        let artists = this._metadata().get('xesam:artist');
        if (Array.isArray(artists))
            return artists.filter(a => typeof a === 'string').join(', ');
        return typeof artists === 'string' ? artists : '';
    }

    get coverUrl() {
        let url = this._metadata().get('mpris:artUrl');
        return typeof url === 'string' ? url : '';
    }

    get app() {
        let entry = unpack(this._root?.get_cached_property('DesktopEntry'));
        if (!entry)
            return null;
        return Shell.AppSystem.get_default().lookup_app(`${entry}.desktop`);
    }

    get name() {
        return this.app?.get_name() ??
            unpack(this._root?.get_cached_property('Identity')) ?? 'Media';
    }

    get canGoNext() {
        return !!this._prop('CanGoNext');
    }

    get canGoPrevious() {
        return !!this._prop('CanGoPrevious');
    }

    _call(method) {
        this._player?.call(method, null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    raise() {
        let app = this.app;
        if (app)
            app.activate();
        else
            this._root?.call('Raise', null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    destroy() {
        this._cancellable.cancel();
        if (this._propsId)
            this._player.disconnect(this._propsId);
        this._player = null;
        this._root = null;
        this._onChanged = () => {};
    }
}

class MediaMenu extends FusionMenu {
    constructor(indicator) {
        super(indicator.actor, 'TOP');
        this._indicator = indicator;
        this.menu.actor.add_style_class_name('fusion-media-menu');
    }

    _buildMenu() {
        let player = this._indicator.player;
        if (!player)
            return;

        // Cover, title and artist
        let info = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        info.add_style_class_name('fusion-media-info');
        let cover = new St.Icon({ style_class: 'fusion-media-cover', icon_size: 56 });
        if (player.coverUrl)
            cover.gicon = new Gio.FileIcon({ file: Gio.File.new_for_uri(player.coverUrl) });
        else
            cover.gicon = player.app?.get_icon() ?? new Gio.ThemedIcon({ name: 'audio-x-generic-symbolic' });
        info.add_child(cover);

        let text = new St.BoxLayout({ vertical: true, y_align: Clutter.ActorAlign.CENTER, x_expand: true });
        let title = new St.Label({ style_class: 'fusion-media-title', text: player.title });
        let artist = new St.Label({ style_class: 'fusion-media-artist', text: player.artist || player.name });
        [title, artist].forEach(l => l.clutter_text.set_ellipsize(Pango.EllipsizeMode.END));
        text.add_child(title);
        text.add_child(artist);
        info.add_child(text);
        this.menu.addMenuItem(info);

        // Transport controls
        let controls = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        controls.add_style_class_name('fusion-media-controls');
        let row = new St.BoxLayout({ x_expand: true, x_align: Clutter.ActorAlign.CENTER });
        let control = (iconName, sensitive, callback) => {
            let button = new St.Button({
                style_class: 'fusion-media-control',
                can_focus: true,
                reactive: sensitive,
                child: new St.Icon({ icon_name: iconName, icon_size: 20 }),
            });
            if (!sensitive)
                button.opacity = 90;
            button.connect('clicked', callback);
            row.add_child(button);
            return button;
        };
        control('media-skip-backward-symbolic', player.canGoPrevious, () => player.previous());
        this._playButton = control(this._playIcon(player), true, () => player.playPause());
        control('media-skip-forward-symbolic', player.canGoNext, () => player.next());
        controls.add_child(row);
        this.menu.addMenuItem(controls);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(`Show ${player.name}`, () => player.raise());
    }

    _playIcon(player) {
        return player.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
    }

    update() {
        let player = this._indicator.player;
        if (this.menu?.isOpen && player && this._playButton)
            this._playButton.child.icon_name = this._playIcon(player);
    }
}

/**
 * "Now playing" in the top bar: app icon + track, click for controls.
 * Follows whichever player is playing, else the one used most recently.
 */
export class MediaIndicator {
    constructor() {
        this._players = new Map();

        this.actor = new St.Button({
            style_class: 'fusion-topbar-button fusion-topbar-media',
            visible: false,
        });
        let box = new St.BoxLayout({ style_class: 'fusion-topbar-media-box' });
        this._icon = new St.Icon({ style_class: 'fusion-topbar-media-icon', icon_size: 14 });
        this._label = new St.Label({
            style_class: 'fusion-topbar-media-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        box.add_child(this._icon);
        box.add_child(this._label);
        this.actor.set_child(box);

        this._menu = new MediaMenu(this);
        this._menu.menu.connect('open-state-changed', (menu, open) => (this.actor.checked = open));
        this.actor.connect('clicked', () => {
            if (this.player)
                this._menu.popup();
        });

        this._nameOwnerId = Gio.DBus.session.signal_subscribe(
            'org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE,
            (conn, sender, path, iface, signal, params) => {
                let [name, oldOwner, newOwner] = params.deep_unpack();
                if (!name.startsWith(MPRIS_PREFIX))
                    return;
                if (oldOwner)
                    this._removePlayer(name);
                if (newOwner)
                    this._addPlayer(name);
            });

        this._cancellable = new Gio.Cancellable();
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE, -1, this._cancellable, (conn, res) => {
                try {
                    let [names] = conn.call_finish(res).deep_unpack();
                    names.filter(n => n.startsWith(MPRIS_PREFIX)).forEach(n => this._addPlayer(n));
                } catch (e) {}
            });
    }

    get player() {
        let ready = [...this._players.values()].filter(p => p.ready);
        return ready.find(p => p.playing) ??
            ready.sort((a, b) => b.lastChange - a.lastChange)[0] ?? null;
    }

    _addPlayer(busName) {
        if (this._players.has(busName))
            return;
        this._players.set(busName, new Player(busName, () => this._sync()));
    }

    _removePlayer(busName) {
        this._players.get(busName)?.destroy();
        this._players.delete(busName);
        this._sync();
    }

    _sync() {
        if (!this.actor)
            return;

        this.onChange?.();
        let player = this.player;
        this.actor.visible = !!player;
        if (!player) {
            this._menu?.close();
            return;
        }

        let app = player.app;
        this._icon.gicon = app?.get_icon() ?? new Gio.ThemedIcon({ name: 'audio-x-generic-symbolic' });
        this._label.text = player.artist ? `${player.title} · ${player.artist}` : player.title;
        if (player.playing)
            this.actor.remove_style_pseudo_class('paused');
        else
            this.actor.add_style_pseudo_class('paused');
        this._menu?.update();
    }

    destroy() {
        this._cancellable.cancel();
        if (this._nameOwnerId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerId);
            this._nameOwnerId = 0;
        }
        this._players.forEach(p => p.destroy());
        this._players.clear();

        this._menu?.destroy();
        this._menu = null;
        this.actor?.destroy();
        this.actor = null;
    }
}

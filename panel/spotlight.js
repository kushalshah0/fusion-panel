import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import { AppSearchProvider } from 'resource:///org/gnome/shell/ui/appDisplay.js';
import { loadRemoteSearchProviders } from 'resource:///org/gnome/shell/ui/remoteSearch.js';
import { getInputSourceManager } from 'resource:///org/gnome/shell/ui/status/keyboard.js';
import { trackTheme } from '../utils/theme.js';

const SHORTCUT = 'spotlight-shortcut';
const MODES = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP;
const WIDTH = 600;
const ICON_SIZE = 28;
const MAX_ROWS = 9;
const MAX_APPS = 5;
const MAX_PER_PROVIDER = 3;
// Other programs are only asked once the typing pauses
const TYPING_PAUSE_MS = 120;
const CALCULATOR = 'org.gnome.Calculator.desktop';
const WEB_SEARCH = 'https://www.google.com/search?q=';

/**
 * macOS-style search in the middle of the screen: apps and power actions at
 * once, then what GNOME's search providers find (files, settings, sums, ...,
 * as chosen in GNOME's search settings), and the web last.
 *
 * Nothing of it exists while it is closed, apart from the shortcut.
 */
export class Spotlight {
    constructor(settings) {
        this._settings = settings;
    }

    enable() {
        // GNOME switches keyboard layouts with the same keys. With one layout
        // that does nothing, so Spotlight can have them
        if (Object.keys(getInputSourceManager().inputSources).length < 2) {
            this._tookLayoutKey = true;
            Main.wm.removeKeybinding('switch-input-source');
        }
        Main.wm.addKeybinding(SHORTCUT, this._settings.gsettings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, MODES, () => this.toggle());
    }

    disable() {
        this.close(false);
        Main.wm.removeKeybinding(SHORTCUT);
        if (this._tookLayoutKey) {
            let manager = getInputSourceManager();
            Main.wm.addKeybinding('switch-input-source',
                new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.keybindings' }),
                Meta.KeyBindingFlags.NONE, Shell.ActionMode.ALL,
                manager._switchInputSource.bind(manager));
        }
    }

    get isOpen() {
        return !!this._overlay;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        let monitor = Main.layoutManager.currentMonitor;
        this._overlay = new St.Widget({
            name: 'fusionSpotlight',
            reactive: true,
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
        });
        trackTheme(this._overlay);

        let width = Math.min(WIDTH, monitor.width - 40);
        this._box = new St.BoxLayout({
            style_class: 'fusion-spotlight',
            vertical: true,
            reactive: true,
            width,
            x: Math.round((monitor.width - width) / 2),
            y: Math.round(monitor.height * 0.2),
        });
        this._entry = new St.Entry({
            style_class: 'fusion-spotlight-entry',
            hint_text: 'Spotlight Search',
            can_focus: true,
            x_expand: true,
            primary_icon: new St.Icon({ icon_name: 'system-search-symbolic', icon_size: 20 }),
        });
        this._list = new St.BoxLayout({
            style_class: 'fusion-spotlight-results', vertical: true, visible: false,
        });
        this._box.add_child(this._entry);
        this._box.add_child(this._list);
        this._overlay.add_child(this._box);
        Main.layoutManager.uiGroup.add_child(this._overlay);

        this._grab = Main.pushModal(this._overlay, { actionMode: Shell.ActionMode.POPUP });
        if (!(this._grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            // Something else holds the keyboard, e.g. an open menu
            Main.popModal(this._grab);
            this._grab = null;
            this._overlay.destroy();
            this._overlay = null;
            return;
        }
        // Fullscreen apps would be drawn over it otherwise
        Meta.disable_unredirect_for_display(global.display);

        this._groups = new Map();
        this._rows = [];
        this._selected = 0;
        this._query = '';
        this._apps = new AppSearchProvider();

        this._overlay.connect('button-press-event', (actor, event) => {
            let [x, y] = event.get_coords();
            let [, bx, by] = this._box.transform_stage_point(x, y);
            if (bx < 0 || by < 0 || bx > this._box.width || by > this._box.height)
                this.close();
            return Clutter.EVENT_PROPAGATE;
        });
        this._entry.clutter_text.connect('text-changed', () => this._onTextChanged());
        this._entry.clutter_text.connect('key-press-event', (text, event) => this._onKey(event));
        this._entry.grab_key_focus();

        this._box.set_pivot_point(0.5, 0);
        this._box.set({ opacity: 0, scale_x: 0.97, scale_y: 0.97 });
        this._box.ease({
            opacity: 255, scale_x: 1, scale_y: 1,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    close(animate = true) {
        if (!this.isOpen)
            return;
        this._stopSearch();
        Main.popModal(this._grab);
        this._grab = null;
        Meta.enable_unredirect_for_display(global.display);

        let overlay = this._overlay;
        this._overlay = null;
        overlay.reactive = false;
        if (animate) {
            overlay.ease({
                opacity: 0,
                duration: 100,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => overlay.destroy(),
            });
        } else {
            overlay.destroy();
        }
        this._box = this._entry = this._list = this._apps = this._providers = null;
        this._groups = this._rows = null;
    }

    // ---- Searching ----

    _stopSearch() {
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._pauseId)
            GLib.source_remove(this._pauseId);
        this._pauseId = 0;
    }

    _onTextChanged() {
        let query = this._entry.text.trim();
        if (query === this._query)
            return;
        this._query = query;
        this._selected = 0;
        this._stopSearch();
        if (!query) {
            this._groups.clear();
            this._render();
            return;
        }

        let search = {
            terms: query.split(/\s+/),
            cancellable: this._cancellable = new Gio.Cancellable(),
        };
        this._ask(this._apps, 'Applications', MAX_APPS, search);
        this._pauseId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TYPING_PAUSE_MS, () => {
            this._pauseId = 0;
            this._providers ??= loadRemoteSearchProviders(
                new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' }));
            this._providers.forEach(provider =>
                this._ask(provider, provider.appInfo.get_name(), MAX_PER_PROVIDER, search));
            return GLib.SOURCE_REMOVE;
        });
    }

    // Results of the previous text stay until the new ones are there, so that
    // the list doesn't flicker while typing
    async _ask(provider, title, limit, { terms, cancellable }) {
        let results = [];
        try {
            let ids = await provider.getInitialResultSet(terms, cancellable);
            ids = provider.filterResults(ids, limit).slice(0, limit);
            if (ids.length && !cancellable.is_cancelled())
                results = await provider.getResultMetas(ids, cancellable);
        } catch (e) {
            console.debug(`[Fusion Panel] Spotlight: ${title}: ${e}`);
        }
        if (cancellable.is_cancelled())
            return;

        if (results.length) {
            this._groups.set(provider.id, {
                title,
                results: results.map(meta => ({
                    name: meta.name,
                    description: meta.description,
                    icon: meta.createIcon(ICON_SIZE) ?? new St.Icon({
                        gicon: provider.appInfo?.get_icon(), icon_size: ICON_SIZE,
                    }),
                    activate: () => this._activateResult(provider, meta, terms),
                })),
            });
        } else if (!this._groups.delete(provider.id) && this._list.visible &&
            provider !== this._apps) {
            return;
        }
        this._render();
    }

    _activateResult(provider, meta, terms) {
        if (meta.clipboardText)
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, meta.clipboardText);
        if (provider.isRemoteProvider)
            provider.activateResult(meta.id, terms);
        else if (meta.id.endsWith('.desktop'))
            Shell.AppSystem.get_default().lookup_app(meta.id)?.activate();
        else
            SystemActions.getDefault().activateAction(meta.id);
    }

    // ---- The list ----

    _render() {
        // Icons are used again by the next list
        this._rows.forEach(row => row.result.icon.get_parent()?.remove_child(row.result.icon));
        this._list.destroy_all_children();
        this._rows = [];
        this._list.visible = this._query !== '';
        if (!this._query)
            return;

        // A sum is what was asked for if there is one, then the apps
        let first = [CALCULATOR, this._apps.id];
        let rank = id => first.includes(id) ? first.indexOf(id) : first.length;
        [...this._groups.entries()].sort(([a], [b]) => rank(a) - rank(b))
            .forEach(([, { title, results }]) => {
                let fitting = results.slice(0, MAX_ROWS - this._rows.length);
                if (!fitting.length)
                    return;
                this._list.add_child(new St.Label({ style_class: 'fusion-spotlight-heading', text: title }));
                fitting.forEach(result => this._addRow(result));
            });

        let query = this._query;
        this._addRow({
            name: `Search the web for “${query}”`,
            icon: new St.Icon({ icon_name: 'web-browser-symbolic', icon_size: 20, width: ICON_SIZE }),
            activate: () => Gio.AppInfo.launch_default_for_uri(
                WEB_SEARCH + encodeURIComponent(query), global.create_app_launch_context(0, -1)),
        });
        this._select(Math.min(this._selected, this._rows.length - 1));
    }

    _addRow(result) {
        let row = new St.Button({ style_class: 'fusion-spotlight-row', x_expand: true });
        let box = new St.BoxLayout({ style_class: 'fusion-spotlight-row-box', x_expand: true });
        result.icon.y_align = Clutter.ActorAlign.CENTER;
        box.add_child(result.icon);
        box.add_child(this._label('fusion-spotlight-name', result.name));
        if (result.description)
            box.add_child(this._label('fusion-spotlight-description', result.description.split('\n')[0]));
        row.set_child(box);
        row.result = result;
        let index = this._rows.push(row) - 1;
        // Moving the mouse selects; the list changing under it doesn't
        row.connect('motion-event', () => this._select(index));
        row.connect('clicked', () => this._activate(index));
        this._list.add_child(row);
    }

    _label(styleClass, text) {
        let label = new St.Label({ style_class: styleClass, text, y_align: Clutter.ActorAlign.CENTER });
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        return label;
    }

    _select(index) {
        this._rows[this._selected]?.remove_style_pseudo_class('selected');
        this._selected = index;
        this._rows[index]?.add_style_pseudo_class('selected');
    }

    _activate(index) {
        let result = this._rows[index]?.result;
        if (!result)
            return;
        this.close();
        if (Main.overview.visible)
            Main.overview.hide();
        try {
            result.activate();
        } catch (e) {
            Main.notifyError('Could not open', e.message);
        }
    }

    _onKey(event) {
        let count = this._rows.length;
        switch (event.get_key_symbol()) {
        case Clutter.KEY_Escape:
            if (this._entry.text)
                this._entry.text = '';
            else
                this.close();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Down:
        case Clutter.KEY_Tab:
            if (count)
                this._select((this._selected + 1) % count);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Up:
        case Clutter.KEY_ISO_Left_Tab:
            if (count)
                this._select((this._selected + count - 1) % count);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
        case Clutter.KEY_ISO_Enter:
            this._activate(this._selected);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
}

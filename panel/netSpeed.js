import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

const ROLE = 'fusion-net-speed';
const INTERVAL_S = 3;
const UNITS = ['KB/s', 'MB/s', 'GB/s'];

Gio._promisify(Gio.File.prototype, 'load_contents_async');

// Short and calm, as in a Mac's menu bar: 0 KB/s, 0.8 KB/s, 12 KB/s, 1.3 MB/s
function speedText(bytes) {
    let amount = bytes / 1000, unit = 0;
    for (; amount >= 999.5 && unit < UNITS.length - 1; unit++)
        amount /= 1000;
    let digits = amount >= 0.05 && amount < 9.95 ? 1 : 0;
    return `${amount.toFixed(digits)} ${UNITS[unit]}`;
}

/**
 * Download and upload speed among the status icons, in every layout: an indicator in
 * GNOME's bar like those of other extensions, which our bars take over anyway.
 */
export class NetSpeed {
    constructor(settings) {
        this._settings = settings;
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['show-net-speed'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._stop();
    }

    _sync() {
        this._stop();
        if (!this._settings.get('show-net-speed'))
            return;

        this._label = new St.Label({ style_class: 'fusion-net-speed', y_align: Clutter.ActorAlign.CENTER });
        this._indicator = new PanelMenu.Button(0, 'Internet Speed', true);
        this._indicator.add_child(this._label);
        Main.panel.addToStatusArea(ROLE, this._indicator, 0, 'right');

        this._cards = new Map();
        this._last = null;
        this._cancellable = new Gio.Cancellable();
        this._show(0, 0);
        this._update();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVAL_S, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._cancellable?.cancel();
        this._cancellable = null;
        this._indicator?.destroy();
        this._indicator = this._label = null;
    }

    async _update() {
        let cancellable = this._cancellable;
        let now = await this._read(cancellable);
        // Turned off meanwhile, or no numbers this time
        if (cancellable.is_cancelled() || !now)
            return;
        let last = this._last;
        this._last = now;
        if (!last)
            return;
        let seconds = (now.time - last.time) / 1e6;
        let down = 0, up = 0;
        now.cards.forEach(([received, sent], name) => {
            // One that just came has no speed yet, and one that came back counts from 0
            let [lastReceived, lastSent] = last.cards.get(name) ?? [received, sent];
            down += Math.max(0, received - lastReceived);
            up += Math.max(0, sent - lastSent);
        });
        this._show(down / seconds, up / seconds);
    }

    _show(down, up) {
        this._label.text = `↓ ${speedText(down)}  ↑ ${speedText(up)}`;
    }

    // Bytes received and sent so far, by network card
    async _read(cancellable) {
        let cards = new Map();
        try {
            let [bytes] = await Gio.File.new_for_path('/proc/net/dev').load_contents_async(cancellable);
            for (let line of new TextDecoder().decode(bytes).split('\n').slice(2)) {
                let [name, counts] = line.split(':');
                if (!counts || !this._isCard(name.trim()))
                    continue;
                let fields = counts.trim().split(/\s+/).map(Number);
                cards.set(name.trim(), [fields[0], fields[8]]);
            }
        } catch (e) {
            return null;
        }
        return { cards, time: GLib.get_monotonic_time() };
    }

    // Only real ones: what goes through a VPN or Docker goes through these as well, and
    // would count twice
    _isCard(name) {
        if (!this._cards.has(name))
            this._cards.set(name, GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS));
        return this._cards.get(name);
    }
}

import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

const ROLE = 'fusion-net-speed';
const INTERVAL_S = 3;
const UNITS = ['KB/s', 'MB/s', 'GB/s'];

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
        this._last = this._read();
        this._show(0, 0);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVAL_S, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._indicator?.destroy();
        this._indicator = this._label = null;
    }

    _update() {
        let now = this._read();
        let seconds = (now.time - this._last.time) / 1e6;
        let down = 0, up = 0;
        now.cards.forEach(([received, sent], name) => {
            // One that just came has no speed yet, and one that came back counts from 0
            let [lastReceived, lastSent] = this._last.cards.get(name) ?? [received, sent];
            down += Math.max(0, received - lastReceived);
            up += Math.max(0, sent - lastSent);
        });
        this._last = now;
        this._show(down / seconds, up / seconds);
    }

    _show(down, up) {
        this._label.text = `↓ ${speedText(down)}  ↑ ${speedText(up)}`;
    }

    // Bytes received and sent so far, by network card
    _read() {
        let cards = new Map();
        try {
            let [, bytes] = GLib.file_get_contents('/proc/net/dev');
            for (let line of new TextDecoder().decode(bytes).split('\n').slice(2)) {
                let [name, counts] = line.split(':');
                if (!counts || !this._isCard(name.trim()))
                    continue;
                let fields = counts.trim().split(/\s+/).map(Number);
                cards.set(name.trim(), [fields[0], fields[8]]);
            }
        } catch (e) {
            // No numbers this time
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

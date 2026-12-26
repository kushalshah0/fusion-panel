/**
 * What stands in the top bar on its own: [actor, the indicator it belongs to].
 * GNOME has the network and VPN icons in one indicator.
 */
export function statusItems({ _indicators: box, _network: network }) {
    return box.get_children().flatMap(indicator => indicator === network
        ? network.get_children().map(icon => [icon, network]) : [[indicator, indicator]]);
}

/**
 * The status icons in the top bar, each on or off in the settings, as in "Show in
 * Menu Bar" on a Mac, and each lighting up on its own under the pointer.
 *
 * GNOME shows Wi-Fi, Bluetooth and VPN only while connected: here they stay, so that
 * a network, device or VPN can be chosen from them at any time.
 */
export class StatusIcons {
    // extras: icons of our own with their settings, [item, key]
    constructor(settings, system, extras = []) {
        this._settings = settings;
        this._system = system;
        let { _network: network, _bluetooth: bluetooth } = system;
        this._network = network;
        this._bluetooth = bluetooth;
        this._order();
        // GNOME leaves out what this computer has no support for
        this._connections = [
            ['topbar-show-wifi', network?._primaryIndicator, network?._wirelessToggle],
            ['topbar-show-vpn', network?._vpnIndicator, network?._vpnToggle],
            ['topbar-show-bluetooth', bluetooth?._indicator, bluetooth?.quickSettingsItems[0]],
        ].filter(([, icon, toggle]) => icon && toggle);
        this._connections.forEach(entry => {
            let [, icon, toggle] = entry;
            let sync = () => this._syncConnection(entry);
            // GNOME goes on showing and hiding them by its own rules
            icon.connectObject('notify::visible', sync, 'notify::icon-name', sync, this);
            toggle.connectObject('notify::visible', sync, 'notify::icon-name', sync, this);
            sync();
        });

        this._keys = new Map([
            [system._system, 'topbar-show-battery'],
            [system._volumeOutput, 'topbar-show-sound'],
            ...extras,
        ]);
        // In use by an app: always shown, as on a Mac
        this._always = [system._remoteAccess, system._camera, system._volumeInput,
            system._location, network, bluetooth];
        this._items = new Set();
        this._takeItems();
        // Other extensions add theirs at any time
        system._indicators.connectObject(
            'child-added', () => this._takeItems(),
            'child-removed', (box, item) => this._items.delete(item), this);

        this._settingsIds = settings.connectKeys([
            ...this._connections.map(([key]) => key),
            ...this._keys.values(), 'topbar-show-other-icons',
        ], () => {
            this._connections.forEach(entry => this._syncConnection(entry));
            this._items.forEach(item => this._syncItem(item, true));
        });
    }

    // As on a Mac: the battery first and Wi-Fi last
    _order() {
        let { _indicators: box, _system: battery } = this._system;
        this._orders = [box, this._network].filter(b => b).map(b => [b, b.get_children()]);
        box.set_child_at_index(battery, 0);
        if (this._network) {
            box.set_child_at_index(this._network, -1);
            this._network.set_child_at_index(this._network._vpnIndicator, 0);
        }
    }

    _takeItems() {
        statusItems(this._system).filter(([item]) => !this._items.has(item)).forEach(([item]) => {
            this._items.add(item);
            item.add_style_class_name('fusion-status-item');
            item.reactive = item.track_hover = true;
            item.connectObject('notify::visible', () => this._syncItem(item), this);
            this._syncItem(item);
        });
    }

    _syncItem(item, settingChanged = false) {
        if (this._always.includes(item) || item.get_parent() === this._network)
            return;
        if (!this._settings.get(this._keys.get(item) ?? 'topbar-show-other-icons'))
            item.visible = false;
        else if (settingChanged)
            this._showByGnomeRules(item);
    }

    _showByGnomeRules(item) {
        item.visible = item.get_children().some(icon => icon.visible);
    }

    _syncConnection([key, icon, toggle]) {
        // The first one also stands for a cable or mobile network in use
        let network = icon === this._network?._primaryIndicator ? this._network : null;
        if (!network?._primaryIndicatorBinding.source && toggle.visible)
            icon.icon_name = toggle.icon_name;
        icon.visible = this._settings.get(key) && (toggle.visible || !!network?._mainConnection);
    }

    destroy() {
        this._settings.disconnectIds(this._settingsIds);
        this._system._indicators.disconnectObject(this);
        this._connections.forEach(([, icon, toggle]) => {
            icon.disconnectObject(this);
            toggle.disconnectObject(this);
        });
        this._items.forEach(item => {
            item.disconnectObject(this);
            item.remove_style_class_name('fusion-status-item');
            item.track_hover = false;
            // As GNOME has them: its indicators react to the pointer, single icons don't
            item.reactive = item.get_parent() !== this._network;
            if (item.get_parent() === this._system._indicators)
                this._showByGnomeRules(item);
        });
        this._orders.forEach(([box, order]) =>
            order.filter(icon => icon.get_parent() === box)
                .forEach((icon, i) => box.set_child_at_index(icon, i)));
        if (this._network?._client)
            this._network._updateIcon();
        if (this._network?._vpnIndicator)
            this._network._vpnIndicator.visible = this._network._vpnToggle.checked;
        if (this._bluetooth?._indicator) {
            this._bluetooth._indicator.icon_name = 'bluetooth-active-symbolic';
            this._bluetooth._sync();
        }
    }
}

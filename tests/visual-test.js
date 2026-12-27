// Visual end-to-end test, evaluated inside a headless GNOME Shell by
// visual-test.sh. Drives a virtual pointer and keyboard so every step is
// visible, and reports to globalThis.FT_STATE.
(async () => {
    const { GLib, Gio, Clutter, St, Shell, Meta } = imports.gi;
    const UUID = 'fusion-panel@kushalshah0';
    const SHOTS = GLib.getenv('FT_SHOTS') || '/tmp/fusion-visual';
    const state = globalThis.FT_STATE = { done: false, results: [] };

    const ext = Main.extensionManager.lookup(UUID);
    const S = ext.stateObj.getSettings();
    const pm = () => Main.extensionManager.lookup(UUID).stateObj._panelManager;
    const dock = () => pm().docks[0];
    const buttons = () => dock().appButtons;
    const button = id => buttons().find(b => b.app.get_id() === id);
    const monitor = Main.layoutManager.primaryMonitor;

    const seat = Clutter.get_default_backend().get_default_seat();
    const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const kbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const now = () => GLib.get_monotonic_time();
    let pos = [monitor.width / 2, monitor.height / 2];
    let shotNo = 0;

    const banner = new St.Label({ style: 'color: white; font-size: 15px; font-weight: bold; padding: 8px 16px; border-radius: 10px;' });
    Main.layoutManager.addTopChrome(banner);
    banner.set_position(20, 44);
    const baseStyle = banner.style;
    const say = (text, color = 'rgba(40,40,60,0.92)') => {
        banner.text = text;
        banner.style = `${baseStyle} background-color: ${color};`;
        banner.get_parent()?.set_child_above_sibling(banner, null);
    };

    const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
    const until = async (fn, ms = 6000) => {
        for (let t = 0; t < ms; t += 100) {
            try { if (fn()) return true; } catch (e) {}
            await sleep(100);
        }
        return false;
    };
    const check = async (name, ok, info = '') => {
        state.results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
        say(`${ok ? '✔' : '✘'} ${name}`, ok ? 'rgba(30,140,70,0.92)' : 'rgba(190,30,40,0.92)');
        await sleep(900);
    };
    const step = async text => { say(`▶ ${text}`); await sleep(700); };

    const move = async (x, y, ms = 500) => {
        let [sx, sy] = pos, n = Math.max(1, Math.round(ms / 16));
        for (let i = 1; i <= n; i++) {
            let t = i / n, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
            ptr.notify_absolute_motion(now(), sx + (x - sx) * e, sy + (y - sy) * e);
            await sleep(16);
        }
        pos = [x, y];
    };
    const center = a => {
        let [x, y] = a.get_transformed_position(), [w, h] = a.get_transformed_size();
        return [x + w / 2, y + h / 2];
    };
    // Magnified neighbours shift icons while the pointer travels: re-aim
    const hover = async (a, ms) => {
        await move(...center(a), ms);
        await sleep(150);
        await move(...center(a), 120);
    };
    const press = b => ptr.notify_button(now(), b, Clutter.ButtonState.PRESSED);
    const release = b => ptr.notify_button(now(), b, Clutter.ButtonState.RELEASED);
    const click = async (b = Clutter.BUTTON_PRIMARY) => { press(b); await sleep(70); release(b); await sleep(250); };
    const key = async (...syms) => {
        syms.forEach(k => kbd.notify_keyval(now(), k, Clutter.KeyState.PRESSED));
        await sleep(60);
        [...syms].reverse().forEach(k => kbd.notify_keyval(now(), k, Clutter.KeyState.RELEASED));
        await sleep(300);
    };
    const away = () => move(monitor.width / 2, monitor.height * 0.4, 400);

    const shot = name => new Promise(resolve => {
        let file = `${SHOTS}/${String(++shotNo).padStart(2, '0')}-${name}.png`;
        Gio.DBus.session.call('org.gnome.Shell.Screenshot', '/org/gnome/Shell/Screenshot',
            'org.gnome.Shell.Screenshot', 'Screenshot', new GLib.Variant('(bbs)', [true, false, file]),
            null, Gio.DBusCallFlags.NONE, -1, null, () => resolve());
    });
    const openPopups = () => Main.uiGroup.get_children()
        .filter(a => a.visible && (a.style_class || '').includes('popup-menu-boxpointer'));
    const windowsOf = id => Shell.AppSystem.get_default().lookup_app(id)?.get_windows() ?? [];
    const launch = async id => {
        Shell.AppSystem.get_default().lookup_app(id).activate();
        // First start of an app can take ~30s here (D-Bus activation timeouts)
        return until(() => windowsOf(id).length > 0, 45000);
    };
    const launcherEntry = (appId, props) => Gio.DBus.session.emit_signal(null, '/fusion/visualtest',
        'com.canonical.Unity.LauncherEntry', 'Update',
        new GLib.Variant('(sa{sv})', [`application://${appId}`, props]));

    const NAUTILUS = 'org.gnome.Nautilus.desktop';
    const CALC = 'org.gnome.Calculator.desktop';
    const EDITOR = 'org.gnome.font-viewer.desktop';
    let vlc = null;

    try {
        // ---------- Layout ----------
        S.set_boolean('touchpad-swipes', false); // the real touchpad must not join in
        // Open since the start; on a busy computer it would stay
        Main.overview.hide();
        await until(() => !Main.overview.visible);
        await step('Switching to Dock layout');
        global.settings.set_strv('favorite-apps', [NAUTILUS, CALC]);
        S.set_string('layout-mode', 'DOCK');
        S.set_boolean('dock-show-documents', true);
        S.set_boolean('show-desktop-hot-corner', true);
        // Settings rebuild the dock on idle: wait for the new one to be laid out
        await sleep(500);
        let laidOut = () => dock()?._box.mapped &&
            Number.isFinite(dock()._box.get_transformed_position()[0]);
        await until(laidOut);
        await sleep(1200);
        await until(laidOut); // a late rebuild on a busy computer
        let [bx] = dock()._box.get_transformed_position(), [bw, bh] = dock()._box.get_transformed_size();
        await check('Dock is floating and centered',
            bw < monitor.width * 0.8 && Math.abs(bx + bw / 2 - monitor.width / 2) < 3,
            `${Math.round(bw)}x${Math.round(bh)}px`);
        await check('Top bar is shown', !!pm()._topBar);
        let barIcons = [];
        let collect = actor => {
            if (!actor.mapped)
                return;
            if (actor.has_style_class_name?.('system-status-icon')) {
                // The picture itself, without the room around it
                let { x1, x2 } = actor.get_theme_node().get_content_box(actor.get_allocation_box());
                barIcons.push([actor.get_transformed_position()[0] + x1, x2 - x1]);
            }
            actor.get_children().forEach(collect);
        };
        collect(pm()._topBar._systemIndicators.actor);
        barIcons.sort((a, b) => a[0] - b[0]);
        let barGaps = barIcons.slice(1).map(([x], i) => Math.round(x - barIcons[i][0] - barIcons[i][1]));
        await check('Top bar icons are evenly spaced', barGaps.length > 1 &&
            barGaps.every(gap => gap === 16), barGaps.join(' '));
        let topBar = pm()._topBar;
        let capsules = [topBar._logo, topBar._appButton, topBar._spotlightButton.child, topBar._controlButton.child,
            Main.panel.statusArea.dateMenu._clockDisplay.get_parent(),
            ...Main.panel.statusArea.quickSettings._indicators.get_children()
                .filter(i => i.mapped && i !== Main.panel.statusArea.quickSettings._network)]
            .map(a => `${Math.round(a.get_transformed_position()[1])}+${a.height}`);
        await check('All highlights in the top bar are equally tall',
            new Set(capsules).size === 1, [...new Set(capsules)].join(' '));
        await shot('dock');

        // ---------- Launching ----------
        await step('Launching Calculator (pinned)');
        await check('Calculator window opened', await launch(CALC));
        await check('Pinned icon shows running dot',
            await until(() => button(CALC).has_style_class_name('running')));

        await step('Launching Fonts (not pinned): icon should grow in');
        await check('Fonts window opened', await launch(EDITOR));
        await check('New icon appears after the pinned apps',
            await until(() => buttons().indexOf(button(EDITOR)) >= 2));
        await sleep(600);
        await shot('launched');

        // ---------- Magnification, tooltips, previews ----------
        await step('Sweeping the pointer across the dock (magnification)');
        let list = buttons(), maxScale = 1;
        await hover(list[0], 600);
        for (let b of list) {
            await hover(b, 350);
            maxScale = Math.max(maxScale, ...buttons().map(x => x._scale));
            if (b === list[1])
                await shot('magnified');
        }
        await check('Icons magnify under the pointer', maxScale > 1.2, `max ${maxScale.toFixed(2)}x`);
        await away();
        await sleep(700);
        await check('Icons settle back after leaving', buttons().every(b => b._scale < 1.01));

        await step('Sweeping across the dock: icons glide');
        let row = dock().magnifiableItems;
        let centres = () => row.map(i => {
            let [x] = i.icon.get_transformed_position();
            return x + i.icon.get_transformed_size()[0] / 2;
        });
        let [rowX] = row[0].get_transformed_position();
        let [endX, endY] = row.at(-1).get_transformed_position();
        await move(rowX + 10, endY + 25, 200);
        await sleep(300);
        let last = centres(), biggest = 0;
        for (let x = rowX + 10; x < endX + 20; x += 3) {
            ptr.notify_absolute_motion(now(), x, endY + 25);
            await sleep(30);
            let current = centres();
            current.forEach((c, i) => (biggest = Math.max(biggest, Math.abs(c - last[i]))));
            last = current;
        }
        await check('No icon jumps, separators included', biggest < 6, `largest step ${biggest.toFixed(1)}px`);
        pos = [endX + 20, endY + 25];
        await away();

        await step('Clicking the logo: the system menu');
        await hover(topBar._logo, 300);
        await click();
        await sleep(500);
        let logoItems = topBar._logoMenu.menu._getMenuItems()
            .filter(i => i.visible && i.label?.text).map(i => i.label.text);
        await check('It has settings, power and lock', topBar._logoMenu.menu.isOpen && topBar._logo.checked &&
            logoItems[0] === 'About This Computer' && logoItems.includes('System Settings…') &&
            logoItems.includes('Lock Screen'), logoItems.join(', '));
        await shot('logo-menu');
        await key(Clutter.KEY_Escape);
        await check('Escape closes it', !topBar._logoMenu.menu.isOpen && !topBar._logo.checked);
        await away();

        await step('Clicking the clock: notification centre');
        let clockButton = Main.panel.statusArea.dateMenu;
        await hover(clockButton, 400);
        await click();
        await sleep(700);
        let [listX, listY] = clockButton._messageList.get_transformed_position();
        let [calX, calY] = clockButton._calendar.get_transformed_position();
        await check('Notifications above the calendar in one column',
            clockButton.menu.isOpen && Math.abs(listX - calX) < 2 && listY < calY && listX > monitor.width / 2);
        await shot('notification-centre');
        await key(Clutter.KEY_Escape);
        await away();

        await step('Clicking the Control Centre icon');
        let systemButton = Main.panel.statusArea.quickSettings;
        let gnomeItems = systemButton.menu._grid.get_children();
        let blurOn = () => pm()._topBar._controlCenter.glass._glass.get_effect('fusion-blur').enabled;
        let blurredUnseen = null;
        let shownId = systemButton.menu.actor.connect('show', () => (blurredUnseen ??= blurOn()));
        await hover(pm()._topBar._controlButton, 400);
        systemButton.menu.actor.disconnect(shownId);
        await click();
        await sleep(700);
        await check('Pointing at it blurs nothing yet, opening does', blurredUnseen === false && blurOn());
        await check('Control centre opens as cards on glass', systemButton.menu.isOpen &&
            gnomeItems.some(i => i.has_style_class_name?.('fusion-cc-card')) &&
            Math.round(systemButton.menu._grid.width) === 364 &&
            !!systemButton.menu._grid.get_first_child().has_style_class_name?.('fusion-cc-glass'));
        await shot('control-centre');
        let focusCard = gnomeItems.find(i => i.title === 'Do Not Disturb');
        await hover(focusCard, 300);
        await click();
        let quiet = focusCard.checked;
        await click();
        await check('A card switches on and off', quiet && !focusCard.checked);
        let detailed = gnomeItems.find(i => i.visible && i.menuEnabled && i._box);
        if (detailed) {
            let wasOn = detailed.checked;
            await hover(detailed, 300);
            await click();
            await sleep(600);
            await check('Clicking a name opens its details without switching it',
                detailed.menu.isOpen && detailed.checked === wasOn, detailed.title);
            await shot('control-centre-details');
            await key(Clutter.KEY_Escape);
        }
        await key(Clutter.KEY_Escape);
        await until(() => !systemButton.menu.isOpen, 1500);
        systemButton.menu.close(0);
        await away();

        await step('A status icon opens its own menu');
        let center = pm()._topBar._controlCenter;
        let activeWindow = global.display.focus_window;
        // As with the desktop icons: a window, but no app
        let titleBar = pm()._topBar;
        titleBar._focusedApp = () => null;
        titleBar._sync();
        await check('The desktop shows no window title', !!activeWindow?.get_title() &&
            titleBar._appLabel.text === 'Desktop' && !titleBar._titleLabel.visible);
        delete titleBar._focusedApp;
        titleBar._sync();
        let networkIcon = systemButton._network.get_children().find(i => i.mapped);
        if (networkIcon) {
            await hover(networkIcon, 400);
            await click();
            await sleep(700);
            await check('The window in use stays active behind the menu',
                activeWindow && global.display.focus_window === activeWindow);
            // Without really switching the network off
            let networkToggle = center._part.items[0], switched = 0;
            networkToggle.activate = () => switched++;
            let look = networkToggle._box.get_first_child()._box;
            let macSwitch = look.get_children().find(a => a.has_style_class_name('fusion-switch'));
            await check('It has a switch beside the name', macSwitch?.mapped &&
                macSwitch.has_style_pseudo_class('checked') === networkToggle.checked);
            let [switchX, switchY] = macSwitch.get_transformed_position();
            await move(networkIcon.get_transformed_position()[0] + 10, switchY + 11, 150);
            await move(switchX + 19, switchY + 11, 150);
            await click();
            await sleep(300);
            await check('Clicking it switches, and the menu stays open',
                switched === 1 && systemButton.menu.isOpen);
            delete networkToggle.activate;
            await check('Only the network shows', systemButton.menu.isOpen &&
                center._part?.items.length === 1 && center._part.items[0].menu.isOpen,
            center._part?.items[0].title);
            await shot('network-menu');
            await hover(pm()._topBar._controlButton, 400);
            await check('Sliding to the Control Centre icon shows everything',
                await until(() => systemButton.menu.isOpen && !center._part, 1500));
            await click();
            await check('Another click closes it', await until(() => !systemButton.menu.isOpen, 1500));
        }
        await away();

        await step('Showing and hiding status icons');
        let vpnToggle = systemButton._network._vpnToggle, vpnIcon = systemButton._network._vpnIndicator;
        let hadVpn = vpnToggle.visible;
        vpnToggle.visible = true;
        await check('The VPN icon shows without a connection', vpnIcon.visible && !vpnToggle.checked);
        pm()._settings.set('topbar-show-vpn', false);
        await check('The setting hides it', await until(() => !vpnIcon.visible, 1000));
        pm()._settings.set('topbar-show-vpn', true);
        await check('And brings it back', await until(() => vpnIcon.visible, 1000));
        vpnToggle.visible = hadVpn;
        let batteryIcon = systemButton._system, hadBattery = batteryIcon.visible;
        pm()._settings.set('topbar-show-battery', false);
        batteryIcon._syncIndicatorsVisible();
        await check('The battery can be hidden', await until(() => !batteryIcon.visible, 1000));
        pm()._settings.set('topbar-show-battery', true);
        await check('And comes back', await until(() => batteryIcon.visible === hadBattery, 1000));
        await hover(pm()._topBar._controlButton, 200);
        await hover(networkIcon ?? batteryIcon, 400);
        await check('A status icon lights up on its own', (networkIcon ?? batteryIcon).hover &&
            systemButton._indicators.get_children().filter(i => i.hover && i !== systemButton._network).length <= 1);
        await away();

        await step('Do Not Disturb: a moon in the top bar');
        let banners = new Gio.Settings({ schema_id: 'org.gnome.desktop.notifications' });
        let hadBanners = banners.get_boolean('show-banners');
        let moon = center._focusIndicator, bell = Main.panel.statusArea.dateMenu._indicator;
        banners.set_boolean('show-banners', false);
        await check('The moon stands in for the bell',
            await until(() => moon.visible && !bell.visible, 1500));
        banners.set_boolean('show-banners', true);
        await check('And goes with it', await until(() => !moon.visible, 1500));
        banners.set_boolean('show-banners', hadBanners);

        await step('Mac window buttons');
        if (!pm()._settings.get('mac-window-buttons')) {
            let wmPreferences = new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.preferences' });
            let styles = ['gtk-3.0', 'gtk-4.0'].map(folder =>
                GLib.build_filenamev([GLib.get_user_config_dir(), folder, 'gtk.css']));
            let read = path => GLib.file_test(path, GLib.FileTest.EXISTS)
                ? new TextDecoder().decode(GLib.file_get_contents(path)[1]) : null;
            let before = JSON.stringify([wmPreferences.get_string('button-layout'), styles.map(read)]);
            pm()._settings.set('mac-window-buttons', true);
            await sleep(300);
            await check('On the left, with a style for apps',
                wmPreferences.get_string('button-layout').startsWith('close') &&
                styles.every(path => read(path)?.startsWith('@import')));
            Main.overview.show();
            await sleep(900);
            let preview = Main.overview._overview.controls._workspacesDisplay._workspacesViews[0]
                ._workspaces[0]._windows[0];
            preview.showOverlay(false);
            await sleep(300);
            await check('The cross in the overview stays on the right',
                preview._closeButton.get_transformed_position()[0] >
                preview.get_transformed_position()[0] + preview.get_transformed_size()[0] / 2);
            let nameTop = preview._title.get_transformed_position()[1];
            await check('The name of a window is below it, clear of the dock',
                preview._title.visible && nameTop + preview._title.height <= monitor.height - dock().height &&
                nameTop > preview._icon.get_transformed_position()[1]);
            Main.overview.hide();
            await until(() => !Main.overview.visible, 1500);
            pm()._settings.set('mac-window-buttons', false);
            await sleep(300);
            await check('Off again: all as before', before ===
                JSON.stringify([wmPreferences.get_string('button-layout'), styles.map(read)]));
        }

        await step('Mac look for GNOME Terminal');
        let terminalSchema = 'org.gnome.Terminal.ProfilesList';
        if (Gio.SettingsSchemaSource.get_default().lookup(terminalSchema, true) &&
            !pm()._settings.get('mac-terminal')) {
            let profiles = new Gio.Settings({
                schema_id: terminalSchema, path: '/org/gnome/terminal/legacy/profiles:/',
            });
            let gtkCss = GLib.build_filenamev([GLib.get_user_config_dir(), 'gtk-3.0', 'gtk.css']);
            let app = new Gio.Settings({ schema_id: 'org.gnome.Terminal.Legacy.Settings' });
            app.set_string('theme-variant', 'dark');
            let state = () => JSON.stringify([profiles.get_strv('list'), profiles.get_string('default'),
                GLib.file_test(gtkCss, GLib.FileTest.EXISTS)
                    ? new TextDecoder().decode(GLib.file_get_contents(gtkCss)[1]) : null,
                app.get_string('theme-variant')]);
            let before = state();
            let [ownList, ownDefault] = JSON.parse(before);
            pm()._settings.set('mac-terminal', true);
            await sleep(300);
            let [list, chosen, css] = JSON.parse(state());
            await check('A profile beside the others, now the default',
                list.length === ownList.length + 1 && ownList.every(id => list.includes(id)) &&
                !ownList.includes(chosen) && list.includes(chosen) && chosen !== ownDefault);
            await check('With a style for the title bar', !!css?.includes('fusion-terminal.css'));
            let look = new Gio.Settings({ schema_id: 'org.gnome.Terminal.Legacy.Profile',
                path: `/org/gnome/terminal/legacy/profiles:/:${chosen}/` });
            let system = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
            let scheme = system.get_string('color-scheme');
            let backgrounds = [];
            for (let name of ['prefer-dark', 'default', 'prefer-dark']) {
                system.set_string('color-scheme', name);
                await sleep(200);
                backgrounds.push(look.get_string('background-color'));
            }
            await check('Light and dark with the system',
                app.get_string('theme-variant') === 'system' &&
                backgrounds.join() === '#212734,#ffffff,#212734', backgrounds.join());
            system.set_string('color-scheme', scheme);
            pm()._settings.set('mac-terminal', false);
            await sleep(300);
            await check('Off again: profiles and style as before', before === state());
        }

        await step('Screenshot thumbnail');
        let thumbnail = Main.extensionManager.lookup('fusion-panel@kushalshah0').stateObj._thumbnail;
        let { Source, Notification } = await import('resource:///org/gnome/shell/ui/messageTray.js');
        let thumbnails = 0;
        thumbnail._show = () => thumbnails++; // no pictures in the user's own folder
        let announce = async () => {
            let source = new Source({ title: 'Screenshot', iconName: 'screenshot-recorded-symbolic' });
            Main.messageTray.add(source);
            source.addNotification(new Notification({ source, title: 'Test', isTransient: true }));
            await sleep(300);
            return Main.messageTray.getSources().includes(source);
        };
        await check('It takes the place of the notification', !await announce() && thumbnails === 1);
        pm()._settings.set('screenshot-thumbnail', false);
        await check('Turned off, the notification shows', await announce() && thumbnails === 1);
        pm()._settings.set('screenshot-thumbnail', true);
        delete thumbnail._show;

        await step('Internet speed');
        if (!pm()._settings.get('show-net-speed')) {
            let meter = Main.extensionManager.lookup('fusion-panel@kushalshah0').stateObj._netSpeed;
            pm()._settings.set('show-net-speed', true);
            await sleep(300);
            await check('In the top bar',
                meter._indicator.mapped && pm()._topBar.actor.contains(meter._indicator));
            // Half a second ago, 1 MB less received and 20 kB less sent on one card; one new card
            let card = (received, sent) => new Map([['a', [received, sent]]]);
            let read = meter._read;
            meter._last = { cards: card(1e6, 1e6), time: 0 };
            meter._read = () => ({ cards: card(2e6, 1.02e6).set('b', [9e9, 9e9]), time: 5e5 });
            meter._update();
            meter._read = read;
            await check('The right speeds', meter._label.text === '↓ 2.0 MB/s  ↑ 40 KB/s', meter._label.text);
            meter._last = meter._read();
            pm()._settings.set('show-net-speed', false);
            await sleep(300);
            await check('Gone when turned off', !Main.panel.statusArea['fusion-net-speed'] && !meter._timeoutId);
        }

        await step('Volume pop-up');
        let osd = pm()._osd;
        Main.osdWindowManager.show(-1, new Gio.ThemedIcon({ name: 'audio-volume-high-symbolic' }), null, 0.5, 1);
        await sleep(400);
        let osdBox = osd.actor;
        await check('In the middle, clear of the dock', osdBox?.opacity === 255 &&
            osdBox.x + osdBox.width / 2 === monitor.x + monitor.width / 2 &&
            osdBox.y + osdBox.height < monitor.y + monitor.height - dock().height);
        await check('Half full at 50%', osd._fill.width === 80);
        await shot('volume');
        await check('Nothing of it stays', await until(() => !osd.actor, 3000));

        await step('Gap below the dock');
        let gapBelow = () => {
            let [, y] = dock()._glass.actor.get_transformed_position();
            return Math.round(monitor.y + monitor.height - y - dock()._glass.actor.height);
        };
        let gap = pm()._settings.get('dock-margin');
        await check('As set', await until(() => gapBelow() === gap, 1500), `${gapBelow()} of ${gap}px`);
        await hover(buttons()[0], 500);
        await check('Also while icons grow', gapBelow() === gap, `${gapBelow()} of ${gap}px`);
        await away();

        await step('Swiping three fingers up and down on an older touchpad');
        let swipes = Main.extensionManager.lookup('fusion-panel@kushalshah0').stateObj._swipes;
        let swipe = async (dx, dy) => {
            swipes._swipe('begin', 0, 0);
            for (let i = 0; i < 20; i++) {
                swipes._swipe('move', dx / 20, dy / 20);
                await sleep(12);
            }
            swipes._swipe('end', 0, 0);
            await sleep(700);
        };
        let onwards = new Gio.Settings({ schema_id: 'org.gnome.desktop.peripherals.touchpad' })
            .get_boolean('natural-scroll') ? -240 : 240;
        await swipe(0, onwards);
        await check('Up opens the overview', Main.overview.visible);
        let searchTop = Main.overview._overview.controls._searchEntry.get_transformed_position()[1];
        await check('The top bar leaves the search entry free',
            searchTop >= pm()._topBar.actor.height, `${Math.round(searchTop)}px`);
        let layout = Main.overview._overview.controls.layout_manager;
        let desktopBox = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        let closed = layout._cachedWorkspaceBoxes.get(0), open = layout._cachedWorkspaceBoxes.get(1);
        await check('Windows go back to their real place, not between the bar and the dock',
            closed.get_height() === desktopBox.height && closed.y1 === desktopBox.y - monitor.y,
            `${closed.get_height()} of ${desktopBox.height}px`);
        await check('The open overview ends above the dock',
            open.y2 <= monitor.height - dock().height, `${open.y2}px`);
        await check('And leaves no room for the hidden dash of GNOME',
            open.y2 >= monitor.height - dock().height - layout._spacing - 20, `${open.y2}px`);
        await shot('overview');
        await swipe(0, -onwards);
        await check('Down closes it', await until(() => !Main.overview.visible, 1500));

        await step('Swiping three fingers sideways: the next app and back');
        let inOrder = buttons().flatMap(b => b.cycleWindows).filter(w => !w.minimized);
        Main.activateWindow(inOrder[0]);
        await sleep(400);
        await swipe(onwards, 0);
        await check('The next app in the dock is in front',
            await until(() => global.display.focus_window === inOrder[1], 1500), `${inOrder.length} windows`);
        await swipe(-onwards, 0);
        await check('The other way goes back',
            await until(() => global.display.focus_window === inOrder[0], 1500));
        await swipe(-onwards, 0);
        await check('Nothing before the first one', global.display.focus_window === inOrder[0]);
        await check('Nothing is left over the windows',
            await until(() => !pm().appSwipes._strip, 1500));
        swipes._sync();
        await away();

        await step('Hovering Files: name tooltip');
        await hover(button(NAUTILUS), 400);
        await check('Tooltip appears', await until(() => button(NAUTILUS)._tooltip?.visible, 2500));
        await shot('tooltip');

        await step('Hovering running Calculator: preview replaces the tooltip');
        await hover(button(CALC), 400);
        await check('Window preview appears',
            await until(() => pm()._previewManager?._previewPopup?.visible, 2500));
        await shot('preview');
        let popup = pm()._previewManager._previewPopup;
        let hovered = buttons().find(b => b.hover)?._icon;
        let clearance = Math.round((hovered?.get_transformed_position()[1] ?? NaN) -
            (popup?.get_transformed_position()[1] ?? NaN) - (popup?.height ?? NaN));
        await check('Preview stays clear of the magnified icon', clearance >= 6, `${clearance}px`);
        await away();
        await sleep(600);

        // ---------- Click and minimize ----------
        await step('Clicking the focused Fonts icon: minimize, then restore');
        let editorWin = windowsOf(EDITOR)[0];
        Main.activateWindow(editorWin);
        await hover(button(EDITOR), 400);
        await click();
        await check('Click on the focused app minimizes it', await until(() => editorWin.minimized, 2000));
        let [ok, rect] = editorWin.get_icon_geometry();
        let [ix] = button(EDITOR).get_transformed_position();
        await check('Minimize animation targets the dock icon', ok && Math.abs(rect.x - ix) < 40);
        await click();
        await check('Clicking again restores and focuses it',
            await until(() => !editorWin.minimized && global.display.focus_window === editorWin, 2000));

        await step('Minimising pours the window into its app icon');
        let effects = () => pm()._minimizeEffect._effects.size;
        let itemCount = dock()._extraItems.length;
        editorWin.minimize();
        await check('The genie effect plays', await until(() => effects() === 1, 1000));
        let target = dock().placeOf(button(EDITOR));
        let [iconX] = button(EDITOR).get_transformed_position();
        await check('It goes to the app icon', Math.abs(target.x - iconX) < 2, `${target.x} ${iconX}`);
        await shot('genie');
        await check('Nothing is added to the dock', await until(() => effects() === 0, 3000) &&
            dock()._extraItems.length === itemCount);
        await sleep(400);
        await hover(button(EDITOR), 400);
        await shot('minimised-window');
        await click();
        await check('A click on the icon brings the window back', await until(() => !editorWin.minimized &&
            effects() === 0 && editorWin.get_compositor_private().opacity === 255, 3000));
        await away();

        await step('Pushing against the edges of a fullscreen app');
        editorWin.make_fullscreen();
        let zone = dock().actor;
        await check('Fullscreen hides the dock', await until(() => !zone.visible, 3000));
        await move(monitor.width / 2, monitor.height - 1, 400);
        await check('The bottom edge brings it back', await until(() => zone.visible, 2000));
        await shot('fullscreen-dock');
        await away();
        await move(monitor.width / 2, 0, 400);
        await check('The top edge brings the top bar back', await until(() => pm()._topBar.actor.visible, 2000));
        await away();
        editorWin.unmake_fullscreen();
        await until(() => zone.visible, 3000);
        await sleep(600);

        await step('Spotlight');
        let spotlight = () => pm()._spotlight;
        let found = text => spotlight()._rows?.some(r => r.result.name.includes(text) ||
            r.result.description?.includes(text));
        await key(Clutter.KEY_Super_L, Clutter.KEY_space);
        await check('Super+Space opens Spotlight', await until(() => spotlight().isOpen, 2000));
        for (let c of 'calc')
            await key(Clutter.unicode_to_keysym(c.codePointAt(0)));
        await check('It finds an app', await until(() => found('Calculator'), 10000));
        await shot('spotlight');
        await key(Clutter.KEY_Escape);
        spotlight()._entry.text = '12*7';
        await check('It does sums', await until(() => found('84'), 30000),
            spotlight()._rows.map(r => r.result.name).join(', '));
        await shot('spotlight-sum');
        await key(Clutter.KEY_Escape);
        await key(Clutter.KEY_Escape);
        await check('Escape closes it', !spotlight().isOpen);

        // ---------- Menus ----------
        await step('Right-clicking Calculator: app menu');
        await hover(button(CALC), 300);
        await click(Clutter.BUTTON_SECONDARY);
        await check('Context menu opens', await until(() => button(CALC)._contextMenu?.menu?.isOpen, 2000));
        await shot('context-menu');
        await key(Clutter.KEY_Escape);
        await check('Escape closes it', !button(CALC)._contextMenu?.menu?.isOpen);

        let extras = dock()._extraItems;
        let downloads = extras.find(i => i.has_style_class_name('fusion-dock-stack'));
        let trash = extras.find(i => i.has_style_class_name('fusion-dock-trash'));
        await check('Downloads, Documents and Trash are in the dock',
            extras.length === 3 && !!downloads && !!trash);

        await step('Clicking Downloads: stack of recent files');
        await hover(downloads, 500);
        await click();
        await check('Stack opens', await until(() => openPopups().length > 0, 2000),
            `${downloads.entries.length} files`);
        await shot('downloads-stack');
        await key(Clutter.KEY_Escape);
        await sleep(300);

        // ---------- Trash ----------
        await step('Trashing a test file: Trash icon should fill');
        let before = trash.itemCount;
        let testFile = Gio.File.new_for_path(`${GLib.get_home_dir()}/.fusion-visual-test.txt`);
        testFile.replace_contents('fusion panel visual test', null, false, Gio.FileCreateFlags.NONE, null);
        testFile.trash(null);
        await check('Trash count updates', await until(() => trash.itemCount === before + 1, 4000),
            `${before} → ${trash.itemCount}`);
        await hover(trash, 500);
        await click(Clutter.BUTTON_SECONDARY);
        await check('Trash menu opens', await until(() => openPopups().length > 0, 2000));
        await shot('trash-menu');
        await key(Clutter.KEY_Escape);

        await step('Dragging Nautilus onto the Trash: unpins it');
        const pinned = id => global.settings.get_strv('favorite-apps').includes(id);
        await hover(button(NAUTILUS), 500);
        press(Clutter.BUTTON_PRIMARY);
        await sleep(150);
        await move(pos[0] + 20, pos[1] - 20, 300);
        await hover(trash, 1200);
        await sleep(300);
        release(Clutter.BUTTON_PRIMARY);
        await check('Pinned app removed by dropping on Trash', await until(() => !pinned(NAUTILUS), 3000));
        await away();
        global.settings.set_strv('favorite-apps', [NAUTILUS, CALC]);
        await sleep(800);

        // ---------- Badges and progress ----------
        await step('App reports 5 unread and a download in progress');
        launcherEntry(CALC, {
            'count': new GLib.Variant('x', 5), 'count-visible': new GLib.Variant('b', true),
            'progress': new GLib.Variant('d', 0), 'progress-visible': new GLib.Variant('b', true),
        });
        for (let i = 0; i <= 10; i++) {
            launcherEntry(CALC, { 'progress': new GLib.Variant('d', i / 10) });
            await sleep(180);
            if (i === 6)
                await shot('badge-progress');
        }
        let calc = button(CALC);
        await check('Badge shows the count', calc._badgeWidget?.visible && calc._badgeWidget.text === '5');
        let fill = calc._progressWidget?.get_child_at_index(0);
        await check('Progress bar fills', calc._progressWidget?.visible && fill.width >= calc._progressWidget.width - 1);
        launcherEntry(CALC, {
            'count-visible': new GLib.Variant('b', false), 'progress-visible': new GLib.Variant('b', false),
        });
        await check('Badge and bar clear', await until(() => !calc._badgeWidget.visible && !calc._progressWidget.visible, 2000));

        // ---------- Super+N ----------
        await step('Super+2 brings back the minimized Calculator');
        let calcWin = windowsOf(CALC)[0];
        calcWin.minimize();
        await sleep(600);
        await key(Clutter.KEY_Super_L, Clutter.KEY_2);
        await check('Super+2 restores and focuses it',
            await until(() => !calcWin.minimized && global.display.focus_window === calcWin, 2500));

        // ---------- Now playing ----------
        await step('Playing a (silent) track in VLC: now playing');
        vlc = Gio.Subprocess.new(['cvlc', '--control', 'dbus', '--loop', `${SHOTS}/Fusion Test Track.wav`],
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        // VLC started without a window doesn't autoplay here: start it over MPRIS
        await until(() => Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.vlc']),
            null, Gio.DBusCallFlags.NONE, -1, null).deep_unpack()[0], 10000);
        Gio.DBus.session.call('org.mpris.MediaPlayer2.vlc', '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player', 'Play', null, null, Gio.DBusCallFlags.NONE, -1, null, null);
        let media = pm()._topBar._media;
        await check('Track shows in the top bar', await until(() => media.actor.visible, 10000),
            media._label.text);
        await hover(media.actor, 600);
        await click();
        await check('Media controls open', await until(() => media._menu.menu.isOpen, 2000));
        await shot('now-playing');
        await hover(media._menu._playButton, 400);
        await click();
        await check('Pause button pauses the player', await until(() => media.player?.status === 'Paused', 3000));
        await key(Clutter.KEY_Escape);
        await check('Paused track is dimmed', media.actor.has_style_pseudo_class('paused'));

        // ---------- Show desktop ----------
        await step('Pushing the pointer into the bottom-right corner');
        let normal = () => global.get_window_actors().map(a => a.meta_window)
            .filter(w => w.get_window_type() === Meta.WindowType.NORMAL);
        await move(monitor.width - 1, monitor.height - 1, 700);
        await check('All windows hide (show desktop)', await until(() => normal().every(w => w.minimized), 2000));
        await shot('show-desktop');
        await move(monitor.width - 60, monitor.height - 200, 400);
        await move(monitor.width - 1, monitor.height - 1, 500);
        await check('Second touch brings them back', await until(() => normal().every(w => !w.minimized), 2000));
        await away();

        // ---------- Theme and layouts ----------
        await step('Switching GNOME to light style');
        let iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        let hasLight = () => {
            for (let a = dock()._box; a; a = a.get_parent()) {
                if (a.has_style_class_name?.('fusion-theme-light'))
                    return true;
            }
            return false;
        };
        iface.set_string('color-scheme', 'prefer-light');
        await check('Dock follows light style', await until(hasLight, 3000));
        await shot('light');
        iface.set_string('color-scheme', 'prefer-dark');
        await sleep(800);

        // ---------- Desktop panel (dash-to-panel style) ----------
        await step('Switching to the desktop panel');
        S.set_int('panel-height', 44);
        S.set_int('panel-margin', 0);
        S.set_string('layout-mode', 'PANEL');
        const desk = () => pm()._panels[0];
        await check('Desktop panel spans the screen', await until(() => {
            let p = desk()?.getPanelActor?.();
            return p?.mapped && Math.abs(p.width - monitor.width) < 2 && pm().docks.length === 0;
        }, 4000));
        await sleep(800);
        let clock = desk()._systemIndicators?._stackedClock;
        await check('Start button, two-line clock and show desktop button',
            !!desk()._startButton && !!desk()._desktopButton && clock?.mapped,
            clock?.get_children().map(l => l.text).join(' / '));
        await shot('desktop-panel');

        await step('Clicking the clock: calendar and notifications');
        let dateMenu = Main.panel.statusArea.dateMenu;
        await hover(dateMenu, 500);
        await click();
        let menuGap = menu => {
            let box = menu._boxPointer.bin.get_first_child();
            return Math.round(desk().getPanelActor().y - box.get_transformed_position()[1] - box.height);
        };
        await check('Notification centre opens 6px above the panel', await until(() =>
            dateMenu.menu.isOpen && menuGap(dateMenu.menu) === 6, 2000), `${menuGap(dateMenu.menu)}px`);
        await shot('notifications');
        await key(Clutter.KEY_Escape);
        await sleep(300);

        await step('Show desktop button, twice');
        let shown = () => normal().filter(w => !w.minimized).length;
        let before2 = shown();
        await hover(desk()._desktopButton, 500);
        await click();
        await check('Show desktop button hides the windows', await until(() => shown() === 0, 2000));
        await click();
        await check('Second click brings them back', await until(() => shown() === before2, 2000));
        await away();

        await step('Right-clicking empty panel space: switch layout');
        let panelActor = desk().getPanelActor();
        let [panelX, panelY] = panelActor.get_transformed_position();
        await move(panelX + panelActor.width * 0.45, panelY + panelActor.height / 2, 500);
        await click(Clutter.BUTTON_SECONDARY);
        let switchItem = null;
        await until(() => {
            let find = a => {
                if (a.mapped && a.label?.text === 'Switch to Dock')
                    switchItem = a;
                a.get_children().forEach(find);
            };
            find(Main.uiGroup);
            return switchItem;
        }, 2000);
        await check('Layout menu opens at the pointer', !!switchItem);
        await shot('layout-menu');
        await hover(switchItem, 400);
        await click();
        await check('Switching to the dock from the menu works',
            await until(() => pm().docks.length === 1 && dock()?._box.mapped, 4000));
        await sleep(1000);
        // The separator isn't clickable, so the click lands on the dock itself
        await hover(dock()._extraSeparator, 500);
        await click(Clutter.BUTTON_SECONDARY);
        let toPanel = null;
        await until(() => {
            let find = a => {
                if (a.mapped && a.label?.text === 'Switch to Desktop Panel')
                    toPanel = a;
                a.get_children().forEach(find);
            };
            find(Main.uiGroup);
            return toPanel;
        }, 2000);
        await check('The dock offers the switch back', !!toPanel);
        await key(Clutter.KEY_Escape);
        await away();

        await step('Centred taskbar (Windows 11 style)');
        S.set_string('layout-mode', 'PANEL');
        S.set_string('panel-taskbar-position', 'CENTER');
        await until(() => desk()?._startButton?.mapped, 4000);
        await sleep(800);
        let [sx] = desk()._startButton.get_transformed_position();
        await check('Start button and apps move to the middle', sx > monitor.width * 0.3);
        await shot('centred-taskbar');
        S.set_string('panel-taskbar-position', 'LEFT');

        await step('Dash-to-panel style');
        S.set_string('panel-style', 'DESKTOP');
        let acts = Main.panel.statusArea.activities.container;
        await until(() => desk()?.getPanelActor().contains(acts) && acts.mapped, 4000);
        await sleep(800);
        // Hidden without notifications, so read the size the theme gives it
        let [, bellSize] = Main.panel.statusArea.dateMenu._indicator.get_theme_node().lookup_length('icon-size', false);
        let focusedTile = desk().appButtons.find(b => b.has_style_class_name('focused'));
        let bar = focusedTile?._indicator;
        let [, tileY] = focusedTile?.get_transformed_position() ?? [0, 0];
        let [, barY] = bar?.get_transformed_position() ?? [0, 0];
        await check('GNOME workspace dots, 16px bell, focus bar on the edge',
            desk().getPanelActor().contains(acts) && bellSize > 0 && bellSize <= 20 &&
            bar?.width === focusedTile?.width && Math.round(barY + bar.height) === Math.round(tileY + focusedTile.height),
            `bell ${bellSize}px, bar ${bar?.width}/${focusedTile?.width}`);
        await shot('dash-to-panel-style');
        // Extensions may add their indicator at any time, or take it away
        let PanelButton = Object.getPrototypeOf(Main.panel.statusArea.quickSettings.constructor);
        let late = new PanelButton(0, 'Late', true);
        late.add_child(new St.Label({ text: 'late', y_align: Clutter.ActorAlign.CENTER }));
        Main.panel.addToStatusArea('fusion-test-late', late);
        let xOf = actor => actor.get_transformed_position()[0];
        await until(() => late.mapped && xOf(late) > 0, 2000);
        await check('An indicator added later shows up in the tray',
            late.mapped && desk().getPanelActor().contains(late) &&
            xOf(late) < xOf(Main.panel.statusArea.quickSettings),
            `mapped ${late.mapped}, at ${xOf(late)}, system menu at ${xOf(Main.panel.statusArea.quickSettings)}`);
        late.destroy();

        // Auto-hide: windows get the whole screen and the panel slides over them
        S.set_boolean('auto-hide', true);
        let fullHeight = () => global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(monitor.index).height === monitor.height;
        let workAreaFull = await until(fullHeight, 4000);
        await check('Auto-hide leaves no gap for windows', workAreaFull,
            `work area ${global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index).height}/${monitor.height}`);
        // Switching apps must not bring a hidden panel back
        await away();
        await until(() => !desk().getPanelActor().visible, 4000);
        let normalWins = global.get_window_actors().map(a => a.meta_window)
            .filter(w => w.get_window_type() === Meta.WindowType.NORMAL);
        for (let w of [...normalWins, ...normalWins]) {
            Main.activateWindow(w);
            await sleep(400);
        }
        await check('Switching apps keeps the hidden panel hidden',
            normalWins.length > 1 && !desk().getPanelActor().visible, `${normalWins.length} windows`);

        // Hide only while a window is in the way
        S.set_string('auto-hide-mode', 'WINDOWS');
        normalWins.forEach(w => w.minimize());
        let panelUp = () => desk()?.getPanelActor()?.visible;
        await check('Panel stays while no window overlaps', await until(panelUp, 5000));
        let overlapWin = normalWins[0];
        overlapWin.unminimize();
        Main.activateWindow(overlapWin);
        await sleep(500);
        let frame = overlapWin.get_frame_rect();
        overlapWin.move_frame(false, frame.x, monitor.y + monitor.height - frame.height + 20);
        await check('Panel hides under an overlapping window', await until(() => !panelUp(), 5000));
        overlapWin.move_frame(false, frame.x, monitor.y);
        S.set_string('auto-hide-mode', 'ALWAYS');
        S.set_boolean('auto-hide', false);
        await until(() => !fullHeight(), 4000);
        await sleep(600);

        await step('Scrolling on the panel goes through the windows');
        normalWins.forEach(w => w.unminimize());
        await sleep(500);
        await move(monitor.width * 0.6, monitor.height - 20, 400);
        let visited = new Set();
        for (let i = 0; i < normalWins.length; i++) {
            ptr.notify_discrete_scroll(now(), Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL);
            await sleep(400);
            visited.add(global.display.focus_window);
        }
        await check('Every window got its turn', visited.size === normalWins.length,
            `${visited.size}/${normalWins.length}`);
        await away();
        await sleep(600);

        S.set_string('panel-style', 'FUSION');
        await until(() => !desk()?.getPanelActor().contains(acts), 4000);
        await sleep(600);
        await check('Workspace dots go back to GNOME', Main.panel.contains(acts));

        S.set_string('layout-mode', 'DOCK');
        await until(() => dock()?._box.mapped, 4000);
        await sleep(800);

        // ---------- Lock screen ----------
        await step('Locking the screen');
        let shield = Main.screenShield;
        shield._loginSession = null; // the real session must not hear of it
        shield.lock(false);
        await sleep(800);
        shield._longLightbox.lightOff();
        shield._shortLightbox.lightOff();
        let lockDialog = shield._dialog, lockClock = lockDialog._clock;
        let userPicture = lockDialog._stack.get_parent().get_children()
            .find(a => a.has_style_class_name?.('fusion-lock-user'));
        await check('Clock at the top, you at the bottom, clear wallpaper', !!userPicture &&
            lockClock._time.get_transformed_position()[1] < monitor.height / 4 &&
            userPicture.get_transformed_position()[1] > monitor.height / 2 &&
            lockDialog._backgroundGroup.get_children().every(b => !b.get_effect('blur')));
        await check('No calendar there', !Main.panel.statusArea.dateMenu.container.visible);
        await shot('lock-screen');
        shield.deactivate(false);
        await check('All back after unlocking', await until(() => dock()?._box.mapped &&
            Main.panel.statusArea.dateMenu.container.visible && !shield._dialog, 5000));
        await sleep(800);

        // ---------- Disable ----------
        await step('Disabling the extension');
        await Main.extensionManager.disableExtension(UUID);
        await sleep(1000);
        let leftovers = [];
        let walk = a => {
            if (a !== banner && (/fusion/i.test(a.style_class || '') || /^fusion/.test(a.name || '')))
                leftovers.push(a.style_class || a.name);
            a.get_children().forEach(walk);
        };
        walk(global.stage);
        await check('Nothing left behind after disable', leftovers.length === 0, leftovers.slice(0, 3).join(', '));
        await check('GNOME top bar is back', Main.panel.visible && Main.panel.mapped);
        await shot('disabled');
    } catch (e) {
        state.results.push(`FAIL  test crashed: ${e}\n${e.stack}`);
    } finally {
        vlc?.force_exit();
        // Only our own test file leaves the trash
        try {
            let trashDir = Gio.File.new_for_uri('trash:///');
            let en = trashDir.enumerate_children('standard::name,standard::display-name', 0, null);
            let info;
            while ((info = en.next_file(null))) {
                if (info.get_display_name().startsWith('.fusion-visual-test'))
                    trashDir.get_child(info.get_name()).delete(null);
            }
        } catch (e) {}
        let failed = state.results.filter(r => r.startsWith('FAIL')).length;
        say(failed ? `${failed} check(s) failed` : `All ${state.results.length} checks passed`,
            failed ? 'rgba(190,30,40,0.92)' : 'rgba(30,140,70,0.92)');
        state.done = true;
    }
})();
'started';

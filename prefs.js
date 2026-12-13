import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class FusionPanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        let settings = this.getSettings();

        // ==========================================
        // PAGE 1: PANEL
        // ==========================================
        let panelPage = new Adw.PreferencesPage({
            title: 'Panel',
            icon_name: 'view-app-grid-symbolic',
        });

        // --- Conflicting extensions ---
        let conflicts = this._findConflicts();
        if (conflicts.length > 0) {
            let warnGroup = new Adw.PreferencesGroup();
            let row = new Adw.ActionRow({
                title: 'Another panel or dock extension is enabled',
                subtitle: `${conflicts.join(', ')} will overlap with Fusion Panel. Disable it in the Extensions app.`,
            });
            row.add_prefix(new Gtk.Image({ icon_name: 'dialog-warning-symbolic', valign: Gtk.Align.CENTER }));
            row.add_css_class('warning');
            warnGroup.add(row);
            panelPage.add(warnGroup);
        }

        // --- Position & Size ---
        let posGroup = new Adw.PreferencesGroup({
            title: 'Position & Size',
            description: 'Configure panel placement and dimensions',
        });

        let posRow = new Adw.ComboRow({ title: 'Panel Position' });
        posRow.set_model(new Gtk.StringList({ strings: ['TOP', 'BOTTOM'] }));
        posRow.set_selected(settings.get_string('panel-position') === 'TOP' ? 0 : 1);
        posRow.connect('notify::selected', () => {
            settings.set_string('panel-position', posRow.get_selected() === 0 ? 'TOP' : 'BOTTOM');
        });
        posGroup.add(posRow);

        posGroup.add(this._createSpinRow(settings, 'panel-height', 'Panel Height', 'Height in pixels', 24, 80, 2));
        posGroup.add(this._createSpinRow(settings, 'panel-margin', 'Panel Margin', 'Creates floating effect', 0, 20, 1));
        posGroup.add(this._createSpinRow(settings, 'panel-border-radius', 'Border Radius', 'Corner rounding', 0, 30, 1));

        panelPage.add(posGroup);

        // --- Appearance ---
        let appearanceGroup = new Adw.PreferencesGroup({ title: 'Appearance' });
        appearanceGroup.add(this._createComboRow(settings, 'theme', 'Theme', 'Auto follows the system light/dark style',
            [['AUTO', 'Auto'], ['DARK', 'Dark'], ['LIGHT', 'Light'], ['GRAPHITE', 'Graphite']]));
        panelPage.add(appearanceGroup);

        // --- Multi Monitor ---
        let monitorGroup = new Adw.PreferencesGroup({
            title: 'Multi-Monitor',
        });

        monitorGroup.add(this._createSwitchRow(settings, 'multi-monitor', 'Panel on All Monitors', 'Show panel on every connected monitor'));

        panelPage.add(monitorGroup);

        // ==========================================
        // PAGE: DOCK
        // ==========================================
        let dockPage = new Adw.PreferencesPage({
            title: 'Dock',
            icon_name: 'user-desktop-symbolic',
        });

        let layoutGroup = new Adw.PreferencesGroup({
            title: 'Layout',
            description: 'Dock: a top bar plus a floating, magnifying dock. Panel: a single full-width bar.',
        });
        layoutGroup.add(this._createComboRow(settings, 'layout-mode', 'Layout', '',
            [['DOCK', 'Top bar + Dock'], ['PANEL', 'Single panel']]));
        dockPage.add(layoutGroup);

        let dockGroup = new Adw.PreferencesGroup({ title: 'Dock' });
        dockGroup.add(this._createSpinRow(settings, 'dock-icon-size', 'Icon Size', 'Size in pixels', 24, 96, 2));

        let magRow = new Adw.SpinRow({
            title: 'Magnification',
            subtitle: 'How much icons grow under the pointer (1.0 = off)',
            adjustment: new Gtk.Adjustment({
                lower: 1.0, upper: 2.5, step_increment: 0.1,
                value: settings.get_double('dock-magnification'),
            }),
            digits: 1,
        });
        magRow.connect('notify::value', () => settings.set_double('dock-magnification', magRow.get_value()));
        dockGroup.add(magRow);

        dockGroup.add(this._createSpinRow(settings, 'dock-margin', 'Distance from Edge', 'Gap below the dock in pixels', 0, 40, 1));
        dockGroup.add(this._createSpinRow(settings, 'dock-border-radius', 'Corner Radius', 'Dock corner rounding', 0, 40, 1));
        dockGroup.add(this._createSwitchRow(settings, 'dock-show-apps-button', 'Applications Button', 'Show the app grid button'));
        dockPage.add(dockGroup);

        let topBarGroup = new Adw.PreferencesGroup({ title: 'Top Bar' });
        topBarGroup.add(this._createSpinRow(settings, 'topbar-height', 'Height', 'Height in pixels', 22, 48, 1));
        topBarGroup.add(this._createSwitchRow(settings, 'topbar-show-window-title', 'Window Title', 'Show the focused window title after the app name'));
        dockPage.add(topBarGroup);

        // ==========================================
        // PAGE 2: BLUR
        // ==========================================
        let blurPage = new Adw.PreferencesPage({
            title: 'Blur',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });

        let blurGroup = new Adw.PreferencesGroup({
            title: 'Blur Effect',
            description: 'Background blur settings',
        });

        blurGroup.add(this._createSwitchRow(settings, 'blur-enabled', 'Enable Blur', 'Apply blur to panel background'));
        blurGroup.add(this._createSpinRow(settings, 'blur-sigma', 'Blur Intensity', 'Higher = more blur (0-100)', 0, 100, 1));

        let brightnessRow = new Adw.SpinRow({
            title: 'Blur Brightness',
            subtitle: '0.0 (dark) to 1.0 (bright)',
            adjustment: new Gtk.Adjustment({
                lower: 0.0, upper: 1.0, step_increment: 0.05,
                value: settings.get_double('blur-brightness'),
            }),
            digits: 2,
        });
        brightnessRow.connect('notify::value', () => {
            settings.set_double('blur-brightness', brightnessRow.get_value());
        });
        blurGroup.add(brightnessRow);

        blurGroup.add(this._createComboRow(settings, 'blur-mode', 'Blur Mode',
            'Live blurs windows behind the panel; Static only blurs the wallpaper (cheaper, exact rounded corners)',
            [['LIVE', 'Live'], ['STATIC', 'Static (wallpaper)']]));

        blurPage.add(blurGroup);

        // ==========================================
        // PAGE 3: TASKBAR
        // ==========================================
        let taskbarPage = new Adw.PreferencesPage({
            title: 'Taskbar',
            icon_name: 'application-x-executable-symbolic',
        });

        let taskbarGroup = new Adw.PreferencesGroup({
            title: 'Taskbar',
            description: 'App icons and behavior',
        });

        taskbarGroup.add(this._createSpinRow(settings, 'icon-size', 'Icon Size', 'Size in pixels', 16, 64, 2));
        taskbarGroup.add(this._createSpinRow(settings, 'icon-margin', 'Icon Spacing', 'Margin between icons', 0, 16, 1));
        taskbarGroup.add(this._createSwitchRow(settings, 'show-favorites', 'Show Favorites', 'Display pinned apps'));
        taskbarGroup.add(this._createSwitchRow(settings, 'show-running-apps', 'Show Running Apps', 'Display open applications'));
        taskbarGroup.add(this._createSwitchRow(settings, 'isolate-workspaces', 'Isolate Workspaces', 'Only show apps from current workspace'));
        taskbarGroup.add(this._createSwitchRow(settings, 'isolate-monitors', 'Isolate Monitors', 'Only show apps with windows on the same monitor'));
        taskbarGroup.add(this._createSwitchRow(settings, 'enable-drag-drop', 'Enable Drag & Drop', 'Reorder icons by dragging'));
        taskbarGroup.add(this._createSwitchRow(settings, 'show-context-menu', 'Right-Click Menu', 'Show context menu on right click'));

        let clickRow = new Adw.ComboRow({
            title: 'Click Action',
            subtitle: 'What happens when clicking an app icon',
        });
        let clickActions = ['TOGGLE', 'CYCLE', 'PREVIEW', 'LAUNCH'];
        clickRow.set_model(new Gtk.StringList({ strings: clickActions }));
        clickRow.set_selected(clickActions.indexOf(settings.get_string('click-action')));
        clickRow.connect('notify::selected', () => {
            settings.set_string('click-action', clickActions[clickRow.get_selected()]);
        });
        taskbarGroup.add(clickRow);

        taskbarPage.add(taskbarGroup);

        // --- Window Previews ---
        let previewGroup = new Adw.PreferencesGroup({
            title: 'Window Previews',
            description: 'Thumbnail previews on hover',
        });

        previewGroup.add(this._createSwitchRow(settings, 'show-window-previews', 'Enable Previews', 'Show window thumbnails on hover'));
        previewGroup.add(this._createSpinRow(settings, 'preview-width', 'Preview Width', 'Thumbnail width', 120, 400, 10));
        previewGroup.add(this._createSpinRow(settings, 'preview-height', 'Preview Height', 'Thumbnail height', 80, 300, 10));
        previewGroup.add(this._createSpinRow(settings, 'preview-delay', 'Preview Delay', 'Delay before showing (ms)', 0, 1000, 50));

        taskbarPage.add(previewGroup);

        // --- Badges ---
        let badgeGroup = new Adw.PreferencesGroup({
            title: 'Notification Badges',
        });

        badgeGroup.add(this._createSwitchRow(settings, 'show-app-badges', 'Show Badges', 'Display notification count on app icons'));

        taskbarPage.add(badgeGroup);

        // ==========================================
        // PAGE 4: CLOCK
        // ==========================================
        let clockPage = new Adw.PreferencesPage({
            title: 'Clock',
            icon_name: 'preferences-system-time-symbolic',
        });

        let clockGroup = new Adw.PreferencesGroup({
            title: 'Clock',
        });

        let clockPosRow = new Adw.ComboRow({ title: 'Clock Position' });
        let clockPositions = ['LEFT', 'CENTER', 'RIGHT'];
        clockPosRow.set_model(new Gtk.StringList({ strings: clockPositions }));
        clockPosRow.set_selected(clockPositions.indexOf(settings.get_string('clock-position')));
        clockPosRow.connect('notify::selected', () => {
            settings.set_string('clock-position', clockPositions[clockPosRow.get_selected()]);
        });
        clockGroup.add(clockPosRow);

        let formatRow = new Adw.EntryRow({ title: 'Clock Format' });
        formatRow.set_text(settings.get_string('clock-format'));
        formatRow.connect('changed', () => {
            settings.set_string('clock-format', formatRow.get_text());
        });
        clockGroup.add(formatRow);

        // Format help
        let formatHelpGroup = new Adw.PreferencesGroup({
            title: 'Format Reference',
            description: '%H = 24h hour, %I = 12h hour, %M = minutes, %S = seconds, %p = AM/PM, %A = weekday, %B = month, %d = day, %Y = year',
        });

        clockGroup.add(this._createSwitchRow(settings, 'show-date', 'Show Date', 'Display date next to time'));
        clockGroup.add(this._createSwitchRow(settings, 'show-workspace-indicator', 'Workspace Indicator', 'Show workspace dots'));

        clockPage.add(clockGroup);
        clockPage.add(formatHelpGroup);

        // ==========================================
        // PAGE 5: BEHAVIOR
        // ==========================================
        let behaviorPage = new Adw.PreferencesPage({
            title: 'Behavior',
            icon_name: 'preferences-system-symbolic',
        });

        // --- Auto-Hide ---
        let autoHideGroup = new Adw.PreferencesGroup({
            title: 'Auto-Hide',
            description: 'Automatically hide the panel when not in use',
        });

        autoHideGroup.add(this._createSwitchRow(settings, 'auto-hide', 'Enable Auto-Hide', 'Panel hides after inactivity'));
        autoHideGroup.add(this._createSpinRow(settings, 'auto-hide-delay', 'Hide Delay', 'Milliseconds before hiding', 200, 5000, 100));
        autoHideGroup.add(this._createSpinRow(settings, 'pressure-threshold', 'Reveal Pressure', 'Mouse pressure to reveal panel', 10, 500, 10));
        autoHideGroup.add(this._createSwitchRow(settings, 'show-panel-on-overview', 'Show in Overview', 'Keep panel visible in Activities'));

        behaviorPage.add(autoHideGroup);

        // --- Animations ---
        let animGroup = new Adw.PreferencesGroup({
            title: 'Animations',
        });

        let animRow = new Adw.ComboRow({
            title: 'Animation Type',
            subtitle: 'Panel show/hide animation style',
        });
        let animTypes = ['NONE', 'SLIDE', 'FADE', 'SCALE'];
        animRow.set_model(new Gtk.StringList({ strings: animTypes }));
        animRow.set_selected(animTypes.indexOf(settings.get_string('animation-type')));
        animRow.connect('notify::selected', () => {
            settings.set_string('animation-type', animTypes[animRow.get_selected()]);
        });
        animGroup.add(animRow);

        animGroup.add(this._createSpinRow(settings, 'animation-duration', 'Animation Duration', 'Duration in milliseconds', 50, 1000, 25));

        behaviorPage.add(animGroup);

        // ==========================================
        // PAGE 6: ABOUT
        // ==========================================
        // ==========================================
        // PAGE 6: ABOUT
        // ==========================================
        let aboutPage = new Adw.PreferencesPage({
            title: 'About',
            icon_name: 'help-about-symbolic',
        });

        let aboutGroup = new Adw.PreferencesGroup({
            title: 'Fusion Panel',
            description: 'A minimal taskbar panel with built-in blur effect.',
        });

        // Developer row
        let developerRow = new Adw.ActionRow({
            title: 'Developer',
            subtitle: 'Kushal Shah',
        });
        developerRow.add_prefix(new Gtk.Image({
            icon_name: 'avatar-default-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        aboutGroup.add(developerRow);

        // Version row
        let versionRow = new Adw.ActionRow({
            title: 'Version',
            subtitle: '1.0',
        });
        versionRow.add_prefix(new Gtk.Image({
            icon_name: 'dialog-information-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        aboutGroup.add(versionRow);

        // License row
        let licenseRow = new Adw.ActionRow({
            title: 'License',
            subtitle: 'GPL v3',
        });
        licenseRow.add_prefix(new Gtk.Image({
            icon_name: 'text-x-generic-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        aboutGroup.add(licenseRow);

        // GitHub row
        let githubRow = new Adw.ActionRow({
            title: 'Source Code',
            subtitle: 'github.com/kushalshah0/fusion-panel',
            activatable: true,
        });
        githubRow.add_prefix(new Gtk.Image({
            icon_name: 'network-workgroup-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        githubRow.add_suffix(new Gtk.Image({
            icon_name: 'go-next-symbolic',
            valign: Gtk.Align.CENTER,
        }));
        githubRow.connect('activated', () => {
            Gio.AppInfo.launch_default_for_uri(
                'https://github.com/kushalshah0/fusion-panel',
                null
            );
        });
        aboutGroup.add(githubRow);

        aboutPage.add(aboutGroup);

        // ==========================================
        // ADD ALL PAGES
        // ==========================================
        window.add(dockPage);
        window.add(panelPage);
        window.add(blurPage);
        window.add(taskbarPage);
        window.add(clockPage);
        window.add(behaviorPage);
        window.add(aboutPage);

        window.set_default_size(650, 750);
    }

    _findConflicts() {
        const known = {
            'dash-to-panel@jderose9.github.com': 'Dash to Panel',
            'dash-to-dock@micxgx.gmail.com': 'Dash to Dock',
            'ubuntu-dock@ubuntu.com': 'Ubuntu Dock',
        };
        let shell = new Gio.Settings({ schema_id: 'org.gnome.shell' });
        let enabled = shell.get_strv('enabled-extensions');
        let disabled = shell.get_strv('disabled-extensions');
        return Object.keys(known)
            .filter(uuid => enabled.includes(uuid) && !disabled.includes(uuid))
            .map(uuid => known[uuid]);
    }

    // Helper: combo row for a string setting; options = [[value, label], ...]
    _createComboRow(settings, key, title, subtitle, options) {
        let row = new Adw.ComboRow({ title, subtitle: subtitle || '' });
        row.set_model(new Gtk.StringList({ strings: options.map(o => o[1]) }));
        let current = options.findIndex(o => o[0] === settings.get_string(key));
        row.set_selected(Math.max(current, 0));
        row.connect('notify::selected', () => {
            settings.set_string(key, options[row.get_selected()][0]);
        });
        return row;
    }

    // Helper: Create a switch row bound to a setting
    _createSwitchRow(settings, key, title, subtitle) {
        let row = new Adw.SwitchRow({
            title: title,
            subtitle: subtitle || '',
        });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    // Helper: Create a spin row bound to a setting
    _createSpinRow(settings, key, title, subtitle, lower, upper, step) {
        let row = new Adw.SpinRow({
            title: title,
            subtitle: subtitle || '',
            adjustment: new Gtk.Adjustment({
                lower: lower,
                upper: upper,
                step_increment: step,
                value: settings.get_int(key),
            }),
        });

        row.connect('notify::value', () => {
            settings.set_int(key, row.get_value());
        });

        return row;
    }
}
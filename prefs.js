import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import { listThemes, loadCursor } from './pointer/cursorThemes.js';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Bookkeeping of the extension, not a user setting
const INTERNAL_KEYS = ['pointer-saved', 'window-buttons-saved', 'terminal-saved',
    'terminal-variant-saved'];

// One-click looks; every other key keeps its current value
const PRESETS = {
    macos: {
        title: 'macOS Dock',
        subtitle: 'Top bar and a floating, magnifying glass dock',
        values: {
            'layout-mode': 'DOCK', 'blur-enabled': true, 'blur-mode': 'LIVE',
            'dock-icon-size': 48, 'dock-magnification': 1.6, 'dock-margin': 8,
            'dock-border-radius': 20, 'glass-opacity': 0.35, 'theme': 'AUTO',
        },
    },
    floating: {
        title: 'Floating Panel',
        subtitle: 'One rounded bar that floats above the bottom edge',
        values: {
            'layout-mode': 'PANEL', 'panel-position': 'BOTTOM', 'panel-margin': 8,
            'panel-border-radius': 16, 'panel-height': 52, 'icon-size': 32,
            'blur-enabled': true, 'blur-mode': 'LIVE', 'panel-bg-color': '',
            'panel-style': 'FUSION',
        },
    },
    desktop: {
        title: 'Desktop Panel',
        subtitle: 'Full-width taskbar with tray, clock, notifications and system menu (like dash-to-panel)',
        values: {
            'layout-mode': 'PANEL', 'panel-position': 'BOTTOM', 'panel-margin': 0,
            'panel-border-radius': 0, 'panel-height': 38, 'icon-size': 26,
            'panel-bg-color': 'rgba(19, 19, 19, 0.4)', 'panel-taskbar-position': 'LEFT',
            'panel-clock-position': 'RIGHT', 'panel-clock-stacked': false,
            'panel-show-start-button': false, 'panel-show-desktop-button': false,
            'panel-style': 'DESKTOP',
        },
    },
    centered: {
        title: 'Centred Taskbar',
        subtitle: 'Full-width bar with the start button and apps in the middle',
        values: {
            'layout-mode': 'PANEL', 'panel-position': 'BOTTOM', 'panel-margin': 0,
            'panel-border-radius': 0, 'panel-height': 48, 'icon-size': 30,
            'panel-bg-color': 'rgba(19, 19, 19, 0.4)', 'panel-taskbar-position': 'CENTER',
            'panel-clock-position': 'RIGHT', 'panel-clock-stacked': true,
            'panel-show-start-button': true, 'panel-show-desktop-button': true,
            'panel-style': 'DESKTOP',
        },
    },
};

const TINTS = {
    dark: [28, 28, 30],
    light: [246, 246, 248],
    graphite: [58, 58, 62],
};

export default class FusionPanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        let settings = this.getSettings();
        this._settings = settings;
        window._settings = settings;

        window.add(this._appearancePage(settings, window));
        window.add(this._dockPage(settings));
        window.add(this._panelPage(settings));
        window.add(this._appsPage(settings));
        window.add(this._pointerPage(settings));
        window.add(this._behaviorPage(settings));
        window.add(this._aboutPage(settings, window));

        window.set_default_size(680, 780);
    }

    // ==========================================
    // APPEARANCE
    // ==========================================
    _appearancePage(settings, window) {
        let page = new Adw.PreferencesPage({
            title: 'Appearance',
            icon_name: 'applications-graphics-symbolic',
        });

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
            page.add(warnGroup);
        }

        // --- Live preview ---
        let previewGroup = new Adw.PreferencesGroup();
        let frame = new Gtk.Frame({ css_classes: ['card'], overflow: Gtk.Overflow.HIDDEN });
        let preview = new Gtk.DrawingArea({ content_height: 150, hexpand: true });
        preview.set_draw_func((area, cr, width, height) => this._drawPreview(cr, width, height));
        frame.set_child(preview);
        previewGroup.add(frame);
        page.add(previewGroup);

        let previewKeys = [
            'theme', 'glass-opacity', 'layout-mode', 'dock-icon-size', 'dock-magnification',
            'dock-border-radius', 'dock-margin', 'panel-border-radius', 'panel-margin',
            'panel-height', 'icon-size', 'blur-enabled', 'blur-sigma', 'blur-brightness',
            'panel-show-start-button', 'panel-taskbar-position', 'panel-clock-position',
            'panel-clock-stacked', 'panel-show-desktop-button', 'panel-style',
            'panel-hover-radius', 'panel-hover-inset',
        ];
        this._interface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        let redraw = () => preview.queue_draw();
        previewKeys.forEach(key => this._follow(settings, key, preview, redraw));
        let ifaceId = this._interface.connect('changed::color-scheme', redraw);
        preview.connect('destroy', () => this._interface.disconnect(ifaceId));

        // --- Presets ---
        let presetGroup = new Adw.PreferencesGroup({
            title: 'Presets',
            description: 'Apply a complete look in one click',
        });
        for (let preset of Object.values(PRESETS)) {
            let row = new Adw.ActionRow({ title: preset.title, subtitle: preset.subtitle });
            let button = new Gtk.Button({ label: 'Apply', valign: Gtk.Align.CENTER });
            button.connect('clicked', () => {
                this._applyValues(settings, preset.values);
                this._toast(window, `${preset.title} applied`);
            });
            row.add_suffix(button);
            presetGroup.add(row);
        }
        page.add(presetGroup);

        // --- Theme & glass ---
        let themeGroup = new Adw.PreferencesGroup({ title: 'Theme' });
        themeGroup.add(this._comboRow(settings, 'theme', 'Theme', 'Auto follows the system light/dark style',
            [['AUTO', 'Auto'], ['DARK', 'Dark'], ['LIGHT', 'Light'], ['GRAPHITE', 'Graphite']]));
        themeGroup.add(this._doubleRow(settings, 'glass-opacity', 'Glass Opacity',
            'How much the tint covers the blur (0 = clear glass)', 0, 1, 0.05, 2));
        page.add(themeGroup);

        let blurGroup = new Adw.PreferencesGroup({ title: 'Blur' });
        blurGroup.add(this._switchRow(settings, 'blur-enabled', 'Enable Blur', 'Frosted glass behind the dock and bars'));
        blurGroup.add(this._comboRow(settings, 'blur-mode', 'Blur Mode',
            'Live blurs windows behind too; Static only blurs the wallpaper (cheaper, exact rounded corners)',
            [['LIVE', 'Live'], ['STATIC', 'Static (wallpaper)']]));
        blurGroup.add(this._intRow(settings, 'blur-sigma', 'Blur Intensity', 'Higher = softer', 0, 100, 1));
        blurGroup.add(this._doubleRow(settings, 'blur-brightness', 'Brightness',
            'Darkens what shows through the glass (1.0 = unchanged)', 0, 1, 0.05, 2));
        page.add(blurGroup);

        return page;
    }

    // Mini dock (or panel) drawn with the current settings
    _drawPreview(cr, width, height) {
        let s = this._settings;
        let theme = s.get_string('theme').toLowerCase();
        if (!TINTS[theme])
            theme = this._interface?.get_string('color-scheme') === 'prefer-dark' ? 'dark' : 'light';
        let light = theme === 'light';

        // Wallpaper
        let bg = new Cairo.LinearGradient(0, 0, width, height);
        bg.addColorStopRGB(0, 0.36, 0.13, 0.33);
        bg.addColorStopRGB(0.55, 0.55, 0.18, 0.38);
        bg.addColorStopRGB(1, 0.85, 0.36, 0.25);
        cr.setSource(bg);
        cr.paint();

        // A light streak, to show what the glass hides
        cr.setSourceRGBA(1, 1, 1, 0.12);
        cr.moveTo(width * 0.15, 0);
        cr.lineTo(width * 0.35, 0);
        cr.lineTo(width * 0.75, height);
        cr.lineTo(width * 0.55, height);
        cr.closePath();
        cr.fill();

        let dock = s.get_string('layout-mode') === 'DOCK';
        let iconSize = dock ? s.get_int('dock-icon-size') : s.get_int('icon-size');
        let scale = Math.min(1, 34 / iconSize);
        let icon = iconSize * scale;
        let count = 6;
        let pad = 5;
        let gap = 6;

        // Magnified sizes (middle icon under the "pointer"); neighbours spread apart
        let mag = dock ? s.get_double('dock-magnification') : 1;
        let sizes = [1, 1 + (mag - 1) * 0.35, mag, 1 + (mag - 1) * 0.35, 1, 1].map(f => icon * f);

        let barW, barH, barX, barY, radius;
        if (dock) {
            barW = sizes.reduce((a, b) => a + b, 0) + (count - 1) * gap + pad * 2;
            barH = icon + pad * 2 + 4;
            barX = (width - barW) / 2;
            barY = height - barH - Math.min(s.get_int('dock-margin'), 16);
            radius = Math.min(s.get_int('dock-border-radius') * scale, barH / 2);
        } else {
            let margin = s.get_int('panel-margin');
            barH = Math.min(s.get_int('panel-height'), 60) * 0.75;
            barW = width - margin * 2;
            barX = margin;
            barY = height - barH - margin;
            radius = Math.min(s.get_int('panel-border-radius'), barH / 2);
        }

        // Glass: blurred backdrop stand-in, brightness, tint, hairline
        let [r, g, b] = TINTS[theme];
        let blur = s.get_boolean('blur-enabled');
        let alpha = s.get_double('glass-opacity');
        if (light)
            alpha = Math.min(alpha + 0.2, 1);
        if (!blur)
            alpha = Math.max(alpha, 0.85);

        let glass = (x, y, w, h, rad) => {
            this._roundedRect(cr, x, y, w, h, rad);
            cr.setSourceRGBA(0.5, 0.25, 0.35, blur ? 0.6 : 0);
            cr.fillPreserve();
            cr.setSourceRGBA(0, 0, 0, blur ? 1 - s.get_double('blur-brightness') : 0);
            cr.fillPreserve();
            cr.setSourceRGBA(r / 255, g / 255, b / 255, alpha);
            cr.fillPreserve();
            cr.setSourceRGBA(1, 1, 1, light ? 0.6 : 0.16);
            cr.setLineWidth(1);
            cr.stroke();
        };
        glass(barX, barY, barW, barH, radius);

        // Icons; in dock mode the middle one is magnified
        let colors = [[0.35, 0.6, 1], [1, 0.62, 0.2], [0.4, 0.8, 0.45], [0.95, 0.35, 0.4], [0.7, 0.5, 1], [0.3, 0.8, 0.85]];
        let baseY = dock ? barY + pad : barY + (barH - icon) / 2;
        let x = dock ? barX + pad : barX + 12;
        let ink = light ? [0.1, 0.1, 0.12, 0.85] : [1, 1, 1, 0.85];

        if (!dock) {
            let startButton = s.get_boolean('panel-show-start-button');
            let rowW = count * icon + (count - 1) * gap + (startButton ? icon * 0.7 + gap : 0);
            if (s.get_string('panel-taskbar-position') === 'CENTER')
                x = barX + (barW - rowW) / 2;

            // Start button: a small four-square logo
            if (startButton) {
                let q = icon * 0.3;
                cr.setSourceRGBA(...ink);
                for (let [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                    cr.rectangle(x + dx * (q + 2), barY + barH / 2 - q - 1 + dy * (q + 2), q, q);
                    cr.fill();
                }
                x += icon * 0.7 + gap;
            }

            // Right: tray dots, two-line clock, show desktop strip
            let right = barX + barW;
            if (s.get_boolean('panel-show-desktop-button')) {
                cr.setSourceRGBA(...ink.slice(0, 3), 0.3);
                cr.rectangle(right - 6, barY + 3, 1, barH - 6);
                cr.fill();
                right -= 8;
            }
            let clockRight = s.get_string('panel-clock-position') === 'RIGHT' ||
                s.get_string('panel-taskbar-position') === 'CENTER';
            let clockX = clockRight ? right - 36 : barX + (barW - 32) / 2;
            cr.setSourceRGBA(...ink);
            let stacked = s.get_boolean('panel-clock-stacked') && s.get_int('panel-height') >= 34;
            if (stacked) {
                cr.rectangle(clockX + 6, barY + barH / 2 - 6, 26, 4);
                cr.fill();
                cr.rectangle(clockX, barY + barH / 2 + 2, 32, 3);
                cr.fill();
            } else {
                cr.rectangle(clockX, barY + barH / 2 - 2, 32, 4);
                cr.fill();
            }
            let trayX = (clockRight ? clockX : right) - 12;
            for (let i = 0; i < 3; i++) {
                cr.arc(trayX - i * 12, barY + barH / 2, 3, 0, Math.PI * 2);
                cr.fill();
            }
        }

        // Dash-to-panel style: the first app is focused, so its highlight
        // shows the corner and inset settings
        if (!dock && s.get_string('panel-style') === 'DESKTOP') {
            let inset = s.get_int('panel-hover-inset') * 0.75;
            this._roundedRect(cr, x - 6, barY + inset, icon + 12, barH - inset * 2,
                s.get_int('panel-hover-radius') * 0.75);
            cr.setSourceRGBA(...(light ? [0, 0, 0, 0.12] : [0.93, 0.93, 0.93, 0.25]));
            cr.fill();
            cr.setSourceRGBA(...(light ? [0.19, 0.19, 0.19, 1] : [0.95, 0.95, 0.95, 1]));
            cr.rectangle(x - 6, barY + barH - inset - 2, icon + 12, 2);
            cr.fill();
        }

        for (let i = 0; i < count; i++) {
            let size = dock ? sizes[i] : icon;
            this._roundedRect(cr, x, baseY + icon - size, size, size, size * 0.24);
            cr.setSourceRGB(...colors[i]);
            cr.fill();

            if (dock && i % 2 === 0) {
                cr.setSourceRGBA(...(light ? [0, 0, 0, 0.6] : [1, 1, 1, 0.85]));
                cr.arc(x + size / 2, baseY + icon + 3, 1.6, 0, Math.PI * 2);
                cr.fill();
            }
            x += size + gap;
        }

        // Top bar in dock mode
        if (dock) {
            glass(-1, -1, width + 2, 19, 0);
            cr.setSourceRGBA(...(light ? [0.1, 0.1, 0.12, 0.9] : [1, 1, 1, 0.9]));
            cr.rectangle(10, 6, 34, 6);
            cr.fill();
            cr.rectangle(width - 46, 6, 36, 6);
            cr.fill();
        }
    }

    _roundedRect(cr, x, y, w, h, r) {
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        cr.newSubPath();
        cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
        cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
        cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
        cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
    }

    // ==========================================
    // DOCK
    // ==========================================
    _dockPage(settings) {
        let page = new Adw.PreferencesPage({
            title: 'Dock',
            icon_name: 'user-desktop-symbolic',
        });

        let layoutGroup = new Adw.PreferencesGroup({
            title: 'Layout',
            description: 'Dock: a top bar plus a floating, magnifying dock. Desktop panel: one taskbar with tray, clock and notifications. Right-click an empty spot on either to switch.',
        });
        layoutGroup.add(this._comboRow(settings, 'layout-mode', 'Layout', '',
            [['DOCK', 'Top bar + Dock'], ['PANEL', 'Desktop panel']]));
        page.add(layoutGroup);

        let dockGroup = new Adw.PreferencesGroup({ title: 'Dock' });
        dockGroup.add(this._intRow(settings, 'dock-icon-size', 'Icon Size', 'Size in pixels', 24, 96, 2));
        dockGroup.add(this._doubleRow(settings, 'dock-magnification', 'Magnification',
            'How much icons grow under the pointer (1.0 = off)', 1, 2.5, 0.1, 1));
        dockGroup.add(this._intRow(settings, 'dock-margin', 'Distance from Edge', 'Gap below the dock in pixels', 0, 40, 1));
        dockGroup.add(this._intRow(settings, 'dock-border-radius', 'Corner Radius', 'Dock corner rounding', 0, 40, 1));
        dockGroup.add(this._switchRow(settings, 'dock-show-apps-button', 'Applications Button', 'Show the app grid button'));
        page.add(dockGroup);

        let extrasGroup = new Adw.PreferencesGroup({
            title: 'Stacks and Trash',
            description: 'Shown at the end of the dock, after a separator',
        });
        extrasGroup.add(this._switchRow(settings, 'dock-show-downloads', 'Downloads',
            'Click for your latest downloads, right-click to open the folder'));
        extrasGroup.add(this._switchRow(settings, 'dock-show-documents', 'Documents',
            'Click for your latest documents, right-click to open the folder'));
        extrasGroup.add(this._switchRow(settings, 'dock-show-trash', 'Trash',
            'Drop a pinned app on it to remove it from the dock; right-click to empty'));
        page.add(extrasGroup);

        let topBarGroup = new Adw.PreferencesGroup({ title: 'Top Bar' });
        topBarGroup.add(this._intRow(settings, 'topbar-height', 'Height', 'Height in pixels', 22, 48, 1));
        topBarGroup.add(this._switchRow(settings, 'topbar-show-window-title', 'Window Title',
            'Show the focused window title after the app name'));
        topBarGroup.add(this._switchRow(settings, 'topbar-show-media', 'Now Playing',
            'Current track from music and video apps, click for controls'));
        page.add(topBarGroup);

        let iconsGroup = new Adw.PreferencesGroup({
            title: 'Show in Top Bar',
            description: 'Each icon opens its own menu. All of them stay in the Control Centre',
        });
        iconsGroup.add(this._switchRow(settings, 'topbar-show-wifi', 'Wi-Fi',
            'Also stands for a cable or mobile network in use'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-bluetooth', 'Bluetooth',
            'On computers with Bluetooth'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-vpn', 'VPN',
            'Once a VPN is set up'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-battery', 'Battery',
            'With the percentage, if that is on in GNOME'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-sound', 'Sound'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-focus', 'Focus',
            'A moon, while Do Not Disturb is on'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-spotlight', 'Spotlight',
            'The search shortcut works without it as well'));
        iconsGroup.add(this._switchRow(settings, 'topbar-show-other-icons', 'Other Icons',
            'Phone, night light, power mode and so on. Microphone, camera and screen sharing always show'));
        page.add(iconsGroup);

        return page;
    }

    // ==========================================
    // SINGLE PANEL
    // ==========================================
    _panelPage(settings) {
        let page = new Adw.PreferencesPage({
            title: 'Panel',
            icon_name: 'view-app-grid-symbolic',
        });

        let itemsGroup = new Adw.PreferencesGroup({
            title: 'Desktop Panel',
            description: 'Used when the layout is Desktop panel. Right-click empty panel space to switch layouts.',
        });
        itemsGroup.add(this._comboRow(settings, 'panel-style', 'Style',
            'Dash-to-panel uses GNOME\'s own tray, clock and workspace dots with full-height app tiles',
            [['DESKTOP', 'Dash-to-panel'], ['FUSION', 'Fusion glass']]));
        itemsGroup.add(this._intRow(settings, 'panel-hover-radius', 'Highlight Corners',
            'Corner radius of the app highlights (dash-to-panel style)', 0, 19, 1));
        itemsGroup.add(this._intRow(settings, 'panel-hover-inset', 'Highlight Inset',
            'Space above and below the app highlights (dash-to-panel style)', 0, 10, 1));
        itemsGroup.add(this._switchRow(settings, 'panel-show-start-button', 'Start Button',
            'Opens the app grid'));
        itemsGroup.add(this._comboRow(settings, 'panel-taskbar-position', 'Taskbar', '',
            [['LEFT', 'Left, after the start button'], ['CENTER', 'Centred']]));
        itemsGroup.add(this._comboRow(settings, 'panel-clock-position', 'Clock and Notifications',
            'A centred taskbar keeps the clock on the right',
            [['RIGHT', 'Right, after the tray'], ['CENTER', 'Centre']]));
        itemsGroup.add(this._switchRow(settings, 'panel-clock-stacked', 'Date Under Time',
            'Two-line clock when the panel is at least 34 px tall'));
        itemsGroup.add(this._switchRow(settings, 'panel-show-desktop-button', 'Show Desktop Button',
            'Thin button at the end of the panel'));
        itemsGroup.add(this._switchRow(settings, 'show-workspace-indicator', 'Workspace Indicator',
            'Workspace dots next to the start button'));
        page.add(itemsGroup);

        let posGroup = new Adw.PreferencesGroup({
            title: 'Size and Position',
        });
        posGroup.add(this._comboRow(settings, 'panel-position', 'Position', '',
            [['BOTTOM', 'Bottom'], ['TOP', 'Top']]));
        posGroup.add(this._intRow(settings, 'panel-height', 'Height', 'Height in pixels', 24, 80, 2));
        posGroup.add(this._intRow(settings, 'panel-margin', 'Margin', 'Floats the panel away from the edges', 0, 20, 1));
        posGroup.add(this._intRow(settings, 'panel-border-radius', 'Corner Radius', 'Corner rounding', 0, 30, 1));
        posGroup.add(this._intRow(settings, 'icon-size', 'Icon Size', 'Size in pixels', 16, 64, 2));
        posGroup.add(this._intRow(settings, 'icon-margin', 'Icon Spacing', 'Margin between icons', 0, 16, 1));

        let colorRow = new Adw.EntryRow({ title: 'Background Colour (CSS, empty = theme glass)' });
        colorRow.set_text(settings.get_string('panel-bg-color'));
        colorRow.connect('changed', () => {
            if (colorRow.get_text() !== settings.get_string('panel-bg-color'))
                settings.set_string('panel-bg-color', colorRow.get_text());
        });
        this._follow(settings, 'panel-bg-color', colorRow, () => {
            if (colorRow.get_text() !== settings.get_string('panel-bg-color'))
                colorRow.set_text(settings.get_string('panel-bg-color'));
        });
        posGroup.add(colorRow);
        page.add(posGroup);

        let monitorGroup = new Adw.PreferencesGroup({ title: 'Multi-Monitor' });
        monitorGroup.add(this._switchRow(settings, 'multi-monitor', 'All Monitors', 'Show the panel or dock on every monitor'));
        monitorGroup.add(this._switchRow(settings, 'isolate-monitors', 'Isolate Monitors', 'Only show apps with windows on the same monitor'));
        page.add(monitorGroup);

        return page;
    }

    // ==========================================
    // APPS
    // ==========================================
    _appsPage(settings) {
        let page = new Adw.PreferencesPage({
            title: 'Apps',
            icon_name: 'application-x-executable-symbolic',
        });

        let group = new Adw.PreferencesGroup({ title: 'App Icons' });
        group.add(this._switchRow(settings, 'show-favorites', 'Show Favorites', 'Display pinned apps'));
        group.add(this._switchRow(settings, 'show-running-apps', 'Show Running Apps', 'Display open applications'));
        group.add(this._switchRow(settings, 'isolate-workspaces', 'Isolate Workspaces', 'Only show apps from the current workspace'));
        group.add(this._switchRow(settings, 'enable-drag-drop', 'Drag and Drop', 'Reorder icons by dragging'));
        group.add(this._switchRow(settings, 'show-context-menu', 'Right-Click Menu', 'Window list, actions, keep in dock, quit'));
        group.add(this._comboRow(settings, 'click-action', 'Click Action', 'What clicking a running app does',
            [['TOGGLE', 'Focus or minimize'], ['CYCLE', 'Cycle windows'], ['CYCLE_MIN', 'Cycle, then minimize'], ['PREVIEW', 'Show previews'], ['LAUNCH', 'New window']]));
        group.add(this._switchRow(settings, 'indicator-icon-color', 'Icon-Coloured Indicators',
            'Running dots take the main colour of the app icon'));
        group.add(this._switchRow(settings, 'show-app-badges', 'Badges', 'Unread counts from apps that report them'));
        group.add(this._switchRow(settings, 'show-app-progress', 'Progress Bars',
            'Download and copy progress from apps that report it'));
        group.add(this._switchRow(settings, 'app-hotkeys', 'Super+1 to 9',
            'Open or focus the apps in the dock, in dock order'));
        page.add(group);

        let previewGroup = new Adw.PreferencesGroup({
            title: 'Window Previews',
            description: 'Thumbnails shown when hovering a running app',
        });
        previewGroup.add(this._switchRow(settings, 'show-window-previews', 'Enable Previews', ''));
        previewGroup.add(this._intRow(settings, 'preview-width', 'Width', 'Thumbnail width', 120, 400, 10));
        previewGroup.add(this._intRow(settings, 'preview-height', 'Height', 'Thumbnail height', 80, 300, 10));
        previewGroup.add(this._intRow(settings, 'preview-delay', 'Delay', 'Milliseconds before showing', 0, 1000, 50));
        previewGroup.add(this._switchRow(settings, 'preview-peek', 'Peek',
            'Hovering a preview shows the window in place and fades the others'));
        page.add(previewGroup);

        return page;
    }

    // ==========================================
    // POINTER
    // ==========================================
    _pointerPage(settings) {
        let page = new Adw.PreferencesPage({
            title: 'Pointer',
            icon_name: 'input-mouse-symbolic',
        });

        let themes = listThemes(this.path);
        let previewGroup = new Adw.PreferencesGroup();
        let box = new Gtk.Box({
            css_classes: ['card'], homogeneous: true, height_request: 110,
        });
        previewGroup.add(box);
        page.add(previewGroup);

        let showPreview = () => {
            while (box.get_first_child())
                box.remove(box.get_first_child());
            let dir = themes.find(t => t.id === settings.get_string('pointer-theme'))?.dir;
            let size = settings.get_int('pointer-size');
            for (let name of ['default', 'pointer', 'text', 'grab', 'ew-resize', 'not-allowed', 'wait']) {
                let cursor = dir && loadCursor(dir, name, size);
                if (cursor)
                    box.append(new Gtk.Picture({
                        paintable: cursor, can_shrink: false,
                        halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
                    }));
            }
        };
        showPreview();
        ['pointer-theme', 'pointer-size'].forEach(key => this._follow(settings, key, box, showPreview));

        let group = new Adw.PreferencesGroup({
            description: 'Apps that are already open may keep the old pointer until they are restarted',
        });
        group.add(this._switchRow(settings, 'pointer-enabled', 'Change the Mouse Pointer',
            'Turning this off brings your previous pointer back'));
        let rows = [
            this._comboRow(settings, 'pointer-theme', 'Theme', '', themes.map(t => [t.id, t.name])),
            this._intRow(settings, 'pointer-size', 'Size', 'Size in pixels', 16, 96, 8),
            this._switchRow(settings, 'pointer-shake', 'Shake to Find',
                'Shake the mouse to enlarge the pointer for a moment'),
        ];
        for (let row of rows) {
            settings.bind('pointer-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
            group.add(row);
        }
        page.add(group);
        return page;
    }

    // ==========================================
    // BEHAVIOR
    // ==========================================
    _behaviorPage(settings) {
        let page = new Adw.PreferencesPage({
            title: 'Behavior',
            icon_name: 'preferences-system-symbolic',
        });

        let autoHideGroup = new Adw.PreferencesGroup({
            title: 'Auto-Hide',
            description: 'Hide the dock and top bar, or the panel, until the pointer reaches the screen edge',
        });
        autoHideGroup.add(this._switchRow(settings, 'auto-hide', 'Enable Auto-Hide', ''));
        autoHideGroup.add(this._comboRow(settings, 'auto-hide-mode', 'Hide', '',
            [['ALWAYS', 'Always'], ['WINDOWS', 'Only when a window overlaps']]));
        autoHideGroup.add(this._shortcutRow(settings, 'toggle-auto-hide-shortcut',
            'Turn Auto-Hide On or Off (shortcut, empty = none)'));
        autoHideGroup.add(this._intRow(settings, 'auto-hide-delay', 'Hide Delay', 'Milliseconds before hiding', 200, 5000, 100));
        autoHideGroup.add(this._switchRow(settings, 'show-panel-on-overview', 'Show in Overview', 'Keep visible in Activities'));
        page.add(autoHideGroup);

        let searchGroup = new Adw.PreferencesGroup({
            title: 'Spotlight',
            description: 'Search apps, files, settings and the web, and do sums. With more than one keyboard layout, Super+Space keeps switching layouts: pick another shortcut then',
        });
        searchGroup.add(this._shortcutRow(settings, 'spotlight-shortcut',
            'Open Spotlight (shortcut, empty = none)'));
        page.add(searchGroup);

        this._addTouchpadGroup(page, settings);

        let desktopGroup = new Adw.PreferencesGroup({ title: 'Desktop' });
        desktopGroup.add(this._switchRow(settings, 'show-desktop-hot-corner', 'Show Desktop Hot Corner',
            'Push the pointer into the bottom-right corner to hide all windows; again to bring them back'));
        desktopGroup.add(this._comboRow(settings, 'scroll-panel-action', 'Scroll on Panel or Dock', '',
            [['WINDOWS', 'Cycle windows'], ['WORKSPACE', 'Switch workspace'], ['VOLUME', 'Change volume'], ['NONE', 'Nothing']]));
        desktopGroup.add(this._switchRow(settings, 'mac-window-buttons', 'Mac Window Buttons',
            'Red, yellow and green on the left. The desktop restarts for a moment; reopen your apps to see it in all of them'));
        desktopGroup.add(this._switchRow(settings, 'mac-terminal', 'Mac Terminal',
            'Colours, font and title bar of Apple\'s Terminal, light or dark with the system. Close all terminals once for the title bar'));
        desktopGroup.add(this._switchRow(settings, 'mac-files', 'Mac Files',
            'Files in the look of the Finder. Close all its windows once to see it'));
        desktopGroup.add(this._switchRow(settings, 'small-osd', 'Small Volume and Brightness Pop-up',
            'A capsule low on the screen, as on a Mac, instead of GNOME\'s own'));
        desktopGroup.add(this._switchRow(settings, 'mac-lock-screen', 'Mac Lock Screen',
            'A large clock at the top and you at the bottom, on the clear wallpaper'));
        desktopGroup.add(this._switchRow(settings, 'screenshot-thumbnail', 'Screenshot Thumbnail',
            'A new screenshot shows in the corner for a moment: click to open it, drag it into any app'));
        desktopGroup.add(this._switchRow(settings, 'dynamic-opacity', 'Dynamic Opacity',
            'The panel or top bar gets more solid while a window is next to it'));
        desktopGroup.add(this._switchRow(settings, 'login-to-desktop', 'Log In to the Desktop',
            'Skip the overview after login'));
        page.add(desktopGroup);

        let animGroup = new Adw.PreferencesGroup({
            title: 'Animations',
            description: 'Turned off automatically when "Reduce Animation" is on in Accessibility',
        });
        animGroup.add(this._comboRow(settings, 'animation-type', 'Show/Hide Animation', '',
            [['SLIDE', 'Slide'], ['FADE', 'Fade'], ['SCALE', 'Scale'], ['NONE', 'None']]));
        animGroup.add(this._intRow(settings, 'animation-duration', 'Duration', 'Milliseconds', 50, 1000, 25));
        page.add(animGroup);

        return page;
    }

    // Touchpads with gestures of their own need no switch and no permission
    _addTouchpadGroup(page, settings) {
        let script = `${this.path}/pointer/touchpad-swipes.py`;
        let access = this._output(['python3', script, '--check']);
        let isOld = access === 'ok' || access === 'denied';

        let group = new Adw.PreferencesGroup({
            title: 'Touchpad',
            description: isOld ? 'Your touchpad has no gestures of its own, so Fusion Panel adds them' : '',
        });
        if (isOld) {
            group.add(this._switchRow(settings, 'touchpad-swipes', 'Three-Finger Swipes',
                'Up for the overview, up again for all apps, down to go back'));
        }
        group.add(this._comboRow(settings, 'swipe-sideways', 'Swipe Left or Right',
            'Apps are in the order of the dock',
            [['APPS', 'Next app'], ['WORKSPACES', 'Next workspace']]));
        if (access === 'denied') {
            let row = new Adw.ActionRow({
                title: 'Permission Needed',
                subtitle: 'Linux keeps the touchpad to itself until you allow it. Asks for your password, once',
            });
            let button = new Gtk.Button({
                label: 'Allow', valign: Gtk.Align.CENTER, css_classes: ['suggested-action'],
            });
            button.connect('clicked', () => {
                button.sensitive = false;
                let process = Gio.Subprocess.new(
                    ['pkexec', 'sh', `${this.path}/tools/allow-touchpad.sh`], Gio.SubprocessFlags.NONE);
                process.wait_async(null, () => {
                    if (this._output(['python3', script, '--check']) !== 'ok') {
                        button.sensitive = true;
                        return;
                    }
                    group.remove(row);
                    // Starts them again, now with permission
                    settings.set_boolean('touchpad-swipes', false);
                    settings.set_boolean('touchpad-swipes', true);
                });
            });
            row.add_suffix(button);
            group.add(row);
        }
        page.add(group);
    }

    _output(command) {
        try {
            let process = Gio.Subprocess.new(command, Gio.SubprocessFlags.STDOUT_PIPE);
            return process.communicate_utf8(null, null)[1].trim();
        } catch (e) {
            return '';
        }
    }

    // ==========================================
    // ABOUT
    // ==========================================
    _aboutPage(settings, window) {
        let page = new Adw.PreferencesPage({
            title: 'About',
            icon_name: 'help-about-symbolic',
        });

        let aboutGroup = new Adw.PreferencesGroup({
            title: 'Fusion Panel',
            description: 'A premium glass dock and panel for GNOME Shell.',
        });

        let rows = [
            ['Developer', 'Kushal Shah', 'avatar-default-symbolic'],
            ['Version', `${this.metadata.version ?? ''}`, 'dialog-information-symbolic'],
            ['License', 'GPL v3', 'text-x-generic-symbolic'],
        ];
        for (let [title, subtitle, icon] of rows) {
            let row = new Adw.ActionRow({ title, subtitle });
            row.add_prefix(new Gtk.Image({ icon_name: icon, valign: Gtk.Align.CENTER }));
            aboutGroup.add(row);
        }

        let githubRow = new Adw.ActionRow({
            title: 'Source Code',
            subtitle: 'github.com/kushalshah0/fusion-panel',
            activatable: true,
        });
        githubRow.add_prefix(new Gtk.Image({ icon_name: 'network-workgroup-symbolic', valign: Gtk.Align.CENTER }));
        githubRow.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic', valign: Gtk.Align.CENTER }));
        githubRow.connect('activated', () => {
            Gio.AppInfo.launch_default_for_uri('https://github.com/kushalshah0/fusion-panel', null);
        });
        aboutGroup.add(githubRow);
        page.add(aboutGroup);

        // --- Backup ---
        let backupGroup = new Adw.PreferencesGroup({
            title: 'Settings Backup',
            description: 'Save your configuration to a file or load one',
        });

        let exportRow = new Adw.ActionRow({ title: 'Export Settings' });
        let exportButton = new Gtk.Button({ label: 'Export…', valign: Gtk.Align.CENTER });
        exportButton.connect('clicked', () => this._exportSettings(settings, window));
        exportRow.add_suffix(exportButton);
        backupGroup.add(exportRow);

        let importRow = new Adw.ActionRow({ title: 'Import Settings' });
        let importButton = new Gtk.Button({ label: 'Import…', valign: Gtk.Align.CENTER });
        importButton.connect('clicked', () => this._importSettings(settings, window));
        importRow.add_suffix(importButton);
        backupGroup.add(importRow);

        let resetRow = new Adw.ActionRow({ title: 'Reset to Defaults' });
        let resetButton = new Gtk.Button({
            label: 'Reset',
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetButton.connect('clicked', () => {
            settings.settings_schema.list_keys().filter(key => !INTERNAL_KEYS.includes(key))
                .forEach(key => settings.reset(key));
            this._toast(window, 'Settings reset');
        });
        resetRow.add_suffix(resetButton);
        backupGroup.add(resetRow);

        page.add(backupGroup);
        return page;
    }

    // Exports only keys that differ from the default, as GVariant text
    _exportSettings(settings, window) {
        let dialog = new Gtk.FileDialog({ title: 'Export Settings', initial_name: 'fusion-panel-settings.json' });
        dialog.save(window, null, (dlg, result) => {
            let file;
            try {
                file = dlg.save_finish(result);
            } catch (e) {
                return; // cancelled
            }

            try {
                file.replace_contents(this.serializeSettings(settings), null, false,
                    Gio.FileCreateFlags.REPLACE_DESTINATION, null);
                this._toast(window, 'Settings exported');
            } catch (e) {
                this._toast(window, `Export failed: ${e.message}`);
            }
        });
    }

    _importSettings(settings, window) {
        let dialog = new Gtk.FileDialog({ title: 'Import Settings' });
        dialog.open(window, null, (dlg, result) => {
            let file;
            try {
                file = dlg.open_finish(result);
            } catch (e) {
                return;
            }

            try {
                let [, contents] = file.load_contents(null);
                let count = this.applySerialized(settings, contents);
                this._toast(window, `Imported ${count} settings`);
            } catch (e) {
                this._toast(window, `Import failed: ${e.message}`);
            }
        });
    }

    serializeSettings(settings) {
        let data = {};
        for (let key of settings.settings_schema.list_keys()) {
            if (INTERNAL_KEYS.includes(key))
                continue;
            let value = settings.get_user_value(key);
            if (value)
                data[key] = value.print(true);
        }
        return new TextEncoder().encode(JSON.stringify({ 'fusion-panel': 1, settings: data }, null, 2));
    }

    // Returns how many keys were applied; unknown or out-of-range keys are skipped
    applySerialized(settings, bytes) {
        let json = JSON.parse(new TextDecoder().decode(bytes));
        let schema = settings.settings_schema;
        let keys = schema.list_keys().filter(key => !INTERNAL_KEYS.includes(key));
        let count = 0;

        for (let [key, text] of Object.entries(json.settings ?? {})) {
            if (!keys.includes(key))
                continue;
            let schemaKey = schema.get_key(key);
            let value = GLib.Variant.parse(schemaKey.get_value_type(), text, null, null);
            if (schemaKey.range_check(value)) {
                settings.set_value(key, value);
                count++;
            }
        }
        return count;
    }

    _toast(window, title) {
        window.add_toast(new Adw.Toast({ title, timeout: 3 }));
    }

    _applyValues(settings, values) {
        for (let [key, value] of Object.entries(values)) {
            let type = settings.settings_schema.get_key(key).get_value_type().dup_string();
            settings.set_value(key, new GLib.Variant(type, value));
        }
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

    // ==========================================
    // Row helpers (they follow outside changes too, e.g. presets)
    // ==========================================
    _switchRow(settings, key, title, subtitle) {
        let row = new Adw.SwitchRow({ title, subtitle: subtitle || '' });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _shortcutRow(settings, key, title) {
        let row = new Adw.EntryRow({ title, show_apply_button: true });
        let sync = () => row.set_text(settings.get_strv(key)[0] ?? '');
        sync();
        row.connect('apply', () => {
            let text = row.get_text().trim();
            if (!text || Gtk.accelerator_parse(text)[0])
                settings.set_strv(key, text ? [text] : []);
            else
                sync();
        });
        this._follow(settings, key, row, sync);
        return row;
    }

    _comboRow(settings, key, title, subtitle, options) {
        let row = new Adw.ComboRow({ title, subtitle: subtitle || '' });
        row.set_model(new Gtk.StringList({ strings: options.map(o => o[1]) }));

        let sync = () => {
            let index = options.findIndex(o => o[0] === settings.get_string(key));
            if (index >= 0 && row.get_selected() !== index)
                row.set_selected(index);
        };
        sync();

        row.connect('notify::selected', () => {
            let value = options[row.get_selected()]?.[0];
            if (value && value !== settings.get_string(key))
                settings.set_string(key, value);
        });
        this._follow(settings, key, row, sync);
        return row;
    }

    _intRow(settings, key, title, subtitle, lower, upper, step) {
        return this._numberRow(settings, key, title, subtitle, lower, upper, step, 0,
            () => settings.get_int(key), v => settings.set_int(key, Math.round(v)));
    }

    _doubleRow(settings, key, title, subtitle, lower, upper, step, digits) {
        return this._numberRow(settings, key, title, subtitle, lower, upper, step, digits,
            () => settings.get_double(key), v => settings.set_double(key, v));
    }

    _numberRow(settings, key, title, subtitle, lower, upper, step, digits, get, set) {
        let row = new Adw.SpinRow({
            title,
            subtitle: subtitle || '',
            digits,
            adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step, value: get() }),
        });
        row.connect('notify::value', () => {
            if (Math.abs(row.get_value() - get()) > 1e-6)
                set(row.get_value());
        });
        this._follow(settings, key, row, () => {
            if (Math.abs(row.get_value() - get()) > 1e-6)
                row.set_value(get());
        });
        return row;
    }

    _follow(settings, key, widget, sync) {
        let id = settings.connect(`changed::${key}`, sync);
        widget.connect('destroy', () => settings.disconnect(id));
    }
}

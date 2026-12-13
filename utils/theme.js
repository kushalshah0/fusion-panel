import Gio from 'gi://Gio';

// Shared theme state: one of 'dark', 'light', 'graphite' resolved from the
// extension's "theme" setting and the system color scheme.
const THEMES = ['dark', 'light', 'graphite'];

let _settings = null;
let _interface = null;
let _interfaceId = 0;
let _settingsIds = [];
const _listeners = new Set();

export function initTheme(settings) {
    _settings = settings;
    _interface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    _interfaceId = _interface.connect('changed::color-scheme', _notify);
    _settingsIds = settings.connectKeys(['theme'], _notify);
}

export function destroyTheme() {
    if (_interface && _interfaceId)
        _interface.disconnect(_interfaceId);
    _interfaceId = 0;
    _interface = null;

    _settings?.disconnectIds(_settingsIds);
    _settingsIds = [];
    _settings = null;
    _listeners.clear();
}

export function currentTheme() {
    let theme = (_settings?.get('theme') ?? 'AUTO').toLowerCase();
    if (THEMES.includes(theme))
        return theme;

    return _interface?.get_string('color-scheme') === 'prefer-dark' ? 'dark' : 'light';
}

export function themeClass() {
    return `fusion-theme-${currentTheme()}`;
}

// Keep an actor's theme class in sync; returns a function that stops tracking
export function trackTheme(actor) {
    let apply = () => {
        THEMES.forEach(t => actor.remove_style_class_name(`fusion-theme-${t}`));
        actor.add_style_class_name(themeClass());
    };
    apply();
    _listeners.add(apply);

    let destroyId = actor.connect('destroy', () => _listeners.delete(apply));
    return () => {
        _listeners.delete(apply);
        try { actor.disconnect(destroyId); } catch (e) {}
    };
}

// Call fn whenever the theme changes; returns a function that stops it
export function onThemeChanged(fn) {
    _listeners.add(fn);
    return () => _listeners.delete(fn);
}

// Base tint colour of the glass for a theme
export function themeTint(theme = currentTheme()) {
    return {
        dark: [28, 28, 30],
        light: [246, 246, 248],
        graphite: [58, 58, 62],
    }[theme] ?? [28, 28, 30];
}

function _notify() {
    _listeners.forEach(fn => fn());
}

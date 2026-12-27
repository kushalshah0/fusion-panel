import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const read = file => new TextDecoder().decode(file.load_contents(null)[1]);
const write = (file, text) => file.replace_contents(new TextEncoder().encode(text), null, false,
    Gio.FileCreateFlags.NONE, null);

/**
 * Puts a style beside the user's gtk.css, with one line in there to load it, or takes
 * both out again (style null). Everything else in gtk.css stays.
 *
 * Beside it, with its pictures built in, as that is all that snaps may read. GTK 3 can't
 * draw such pictures: there they stay files of the extension.
 */
export function setGtkStyle(version, name, style) {
    let folder = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_config_dir(), version]));
    let main = folder.get_child('gtk.css');
    let own = folder.get_child(`fusion-${name}.css`);
    let mark = `/* Fusion Panel ${name.replace('-', ' ')} */`;
    try {
        if (style) {
            GLib.mkdir_with_parents(folder.get_path(), 0o700);
            write(own, read(style).replace(/url\("([\w-]+\.svg)"\)/g, (url, picture) => {
                if (version === 'gtk-3.0')
                    return `url("${style.get_parent().get_child(picture).get_uri()}")`;
                let [, bytes] = style.get_parent().get_child(picture).load_contents(null);
                return `url("data:image/svg+xml;base64,${GLib.base64_encode(bytes)}")`;
            }));
        }
        let old = main.query_exists(null) ? read(main) : '';
        let rest = old.split('\n').filter(line => !line.endsWith(mark)).join('\n');
        // Imports have to come first in the file
        let text = style ? `@import url("${own.get_uri()}"); ${mark}\n${rest}` : rest;
        if (text === '')
            main.query_exists(null) && main.delete(null);
        else if (text !== old)
            write(main, text);
        if (!style && own.query_exists(null))
            own.delete(null);
    } catch (e) {
        console.warn(`[Fusion Panel] Could not change ${main.get_path()}: ${e.message}`);
    }
}

import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';

const OWN = { 'Fusion-White': 'Fusion White', 'Fusion-Black': 'Fusion Black' };
const IMAGE = 0xfffd0002;

// Our themes, then every installed one: [{ id, name, dir }]
export function listThemes(extensionPath) {
    let themes = Object.entries(OWN).map(([id, name]) => (
        { id, name, dir: GLib.build_filenamev([extensionPath, 'cursors', id, 'cursors']) }));

    let installed = [];
    for (let root of [`${GLib.get_home_dir()}/.icons`, '/usr/share/icons']) {
        let entries;
        try {
            entries = GLib.Dir.open(root, 0);
        } catch (e) {
            continue;
        }
        let id;
        while ((id = entries.read_name())) {
            let dir = `${root}/${id}/cursors`;
            if (!OWN[id] && !installed.some(t => t.id === id) && GLib.file_test(dir, GLib.FileTest.IS_DIR))
                installed.push({ id, name: id, dir });
        }
    }
    return [...themes, ...installed.sort((a, b) => a.name.localeCompare(b.name))];
}

// First frame of a cursor in the size closest to the wanted one, or null
export function loadCursor(dir, name, size) {
    const FALLBACK = {
        default: 'left_ptr', pointer: 'hand2', text: 'xterm', wait: 'watch',
        grab: 'hand1', 'ew-resize': 'sb_h_double_arrow', 'not-allowed': 'crossed_circle',
    };
    let bytes = null;
    for (let file of [name, FALLBACK[name]]) {
        try {
            bytes ??= GLib.file_get_contents(`${dir}/${file}`)[1];
        } catch (e) {}
    }
    if (!bytes)
        return null;

    // Xcursor: "Xcur", header size, version, count, then [type, size, offset]
    let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let u32 = offset => view.getUint32(offset, true);
    if (bytes.length < 16 || new TextDecoder().decode(bytes.slice(0, 4)) !== 'Xcur')
        return null;

    let best = null;
    for (let i = 0, at = u32(4); i < u32(12); i++, at += 12) {
        let distance = Math.abs(u32(at + 4) - size);
        if (u32(at) === IMAGE && (!best || distance < best.distance))
            best = { distance, offset: u32(at + 8) };
    }
    if (!best)
        return null;

    let width = u32(best.offset + 16), height = u32(best.offset + 20);
    let start = best.offset + 36;
    return Gdk.MemoryTexture.new(width, height, Gdk.MemoryFormat.B8G8R8A8_PREMULTIPLIED,
        new GLib.Bytes(bytes.slice(start, start + width * height * 4)), width * 4);
}

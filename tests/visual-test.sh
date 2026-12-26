#!/usr/bin/env bash
# Runs GNOME Shell off-screen and plays through every Fusion Panel feature
# with a virtual pointer and keyboard. A live viewer window mirrors it, and
# the run is saved as a video. Settings live in memory, and simulated input
# stays inside the test shell: your real desktop and settings are untouched.
#
#   tests/visual-test.sh            run, then close the viewer
#   KEEP=1 tests/visual-test.sh     leave the viewer open afterwards
set -u
cd "$(dirname "$0")/.."

if [ -z "${FT_INNER:-}" ]; then
    export FT_INNER=1 FT_SHOTS="${FT_SHOTS:-/tmp/fusion-visual}"
    rm -rf "$FT_SHOTS" && mkdir -p "$FT_SHOTS/frames"
    # Only the viewer may reach the real display; test apps must open in the test shell
    export FT_REAL_DISPLAY="${DISPLAY:-}"
    exec env -u DISPLAY -u WAYLAND_DISPLAY dbus-run-session -- "$0"
fi

export GSETTINGS_BACKEND=memory
# Files the features write go here, not into your own ~/.config
USER_DIRS="${XDG_CONFIG_HOME:-$HOME/.config}/user-dirs.dirs"
export XDG_CONFIG_HOME="$FT_SHOTS/config"
mkdir -p "$XDG_CONFIG_HOME"
[ -f "$USER_DIRS" ] && cp "$USER_DIRS" "$XDG_CONFIG_HOME/"
SIZE="${SIZE:-1440x900}"
LOG="$FT_SHOTS/shell.log"
LIVE="$FT_SHOTS/live.png"

ffmpeg -loglevel error -y -f lavfi -i anullsrc=r=22050:cl=mono -t 300 "$FT_SHOTS/Fusion Test Track.wav"
glib-compile-schemas schemas/

# Headless, not --nested: on X11 a nested shell sends simulated input to the real screen
gnome-shell --headless --wayland --wayland-display=fusion-test-0 \
    --virtual-monitor "$SIZE" --unsafe-mode >"$LOG" 2>&1 &
SHELL_PID=$!
dbus-update-activation-environment WAYLAND_DISPLAY=fusion-test-0
export WAYLAND_DISPLAY=fusion-test-0
VIEW_PID=
FRAMES_PID=
trap 'kill $FRAMES_PID $SHELL_PID 2>/dev/null; wait $SHELL_PID 2>/dev/null; [ -z "${KEEP:-}" ] && kill $VIEW_PID 2>/dev/null' EXIT

ev() {
    gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell \
        -m org.gnome.Shell.Eval "$1" 2>/dev/null
}

for _ in $(seq 60); do
    ev 'Main.layoutManager._startingUp' | grep -q "'false'" && break
    sleep 0.5
done

(
    n=0
    while kill -0 $SHELL_PID 2>/dev/null; do
        f=$(printf '%s/frames/%05d.png' "$FT_SHOTS" $((n += 1)))
        gdbus call --session -d org.gnome.Shell.Screenshot -o /org/gnome/Shell/Screenshot \
            -m org.gnome.Shell.Screenshot.Screenshot true false "$f" >/dev/null 2>&1 &&
            cp "$f" "$LIVE.tmp" && mv "$LIVE.tmp" "$LIVE"
        sleep 0.1
    done
) &
FRAMES_PID=$!
DISPLAY="$FT_REAL_DISPLAY" WAYLAND_DISPLAY= python3 tests/live-view.py "$LIVE" 2>/dev/null &
VIEW_PID=$!

sleep 2
# The in-memory settings start from Ubuntu's defaults: drop its dock and desktop icons
for uuid in ubuntu-dock@ubuntu.com ding@rastersoft.com; do
    ev "Main.extensionManager.disableExtension('$uuid')" >/dev/null
done
ev "Main.extensionManager.enableExtension('fusion-panel@kushalshah0')" >/dev/null
sleep 2

START=$(date +%s)
ev "$(cat tests/visual-test.js)" >/dev/null
for _ in $(seq 300); do
    ev 'FT_STATE.done' | grep -q "'true'" && break
    sleep 1
done
sleep 3
kill $FRAMES_PID 2>/dev/null

echo "=== Fusion Panel visual test ==="
ev 'FT_STATE.results.join(" @@ ")' | sed -e "s/^(true, '\"//" -e "s/\"')$//" -e 's/ @@ /\n/g'
grep -E "JS ERROR|fusion-panel@" "$LOG" | head -20

FPS=$(( $(ls "$FT_SHOTS/frames" | wc -l) / ($(date +%s) - START + 4) + 1 ))
ffmpeg -loglevel error -y -framerate "$FPS" -i "$FT_SHOTS/frames/%05d.png" \
    -vf "scale=1280:-2" -pix_fmt yuv420p "$FT_SHOTS/test-run.mp4" && rm -rf "$FT_SHOTS/frames"
echo "Video: $FT_SHOTS/test-run.mp4"
echo "Screenshots: $FT_SHOTS"

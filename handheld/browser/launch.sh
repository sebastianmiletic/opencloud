#!/bin/sh
# HELP: Browse OpenCloud in a fullscreen browser. Press Start and Select to close.
# ICON: video
# GRID: OpenCloud Browser
set -eu

runtime=/opt/opencloud-browser
app_dir=${1:-$(dirname "$0")}
cd "$app_dir"
exec 9>"$runtime/.launch-lock"
flock -n 9 || exit 0
umask 077
exec >"$runtime/launch.log" 2>&1

cd "$runtime"
# Resolve with muOS every time, including after switching Wi-Fi networks.
install -m 644 /etc/resolv.conf etc/resolv.conf
url=${OPENCLOUD_BROWSER_URL:-https://opencloud-web.onrender.com/?muos=1}
old_vt=$(cat /sys/class/tty/tty0/active)
auth=/run/opencloud.Xauthority
pad_pid= x_pid= wm_pid= browser_pid= audio_pid=
paused_menus=
proc_mounted= sys_mounted= dev_mounted= shm_mounted= pulse_mounted=
cleanup() {
    trap - EXIT HUP INT TERM
    for pid in "$browser_pid" "$wm_pid" "$x_pid" "$audio_pid" "$pad_pid"; do
        [ -z "$pid" ] || kill "$pid" 2>/dev/null || :
    done
    wait 2>/dev/null || :
    chvt "${old_vt#tty}" 2>/dev/null || :
    for pid in $paused_menus; do
        [ "$(readlink "/proc/$pid/exe" 2>/dev/null)" != /opt/muos/frontend/muxfrontend ] ||
            kill -CONT "$pid" 2>/dev/null || :
    done
    [ -z "$pulse_mounted" ] || umount run/pipewire-0
    [ -z "$shm_mounted" ] || umount dev/shm
    [ -z "$dev_mounted" ] || umount dev
    [ -z "$sys_mounted" ] || umount sys
    [ -z "$proc_mounted" ] || umount proc
    rm -f "run/opencloud-pad-device" "run/opencloud.xorg.conf" ".$auth"
}
trap cleanup EXIT
trap 'exit 0' HUP INT TERM

# fbdev is shared across virtual terminals. A menu still running during
# a remote launch must stop drawing until the browser releases the screen.
for process in /proc/[0-9]*; do
    [ "$(readlink "$process/exe" 2>/dev/null)" = /opt/muos/frontend/muxfrontend ] || continue
    grep -q '^State:[[:space:]]*[Tt]' "$process/status" && continue
    for descriptor in "$process"/fd/*; do
        [ "$(readlink "$descriptor" 2>/dev/null)" = /dev/fb0 ] || continue
        pid=${process##*/}
        if kill -STOP "$pid" 2>/dev/null; then paused_menus="$paused_menus $pid"; fi
        break
    done
done

mount -t proc -o nosuid,nodev,noexec proc proc
proc_mounted=1
mount -t sysfs -o ro,nosuid,nodev,noexec sysfs sys
sys_mounted=1
mount --bind /dev dev
dev_mounted=1
mount --bind /dev/shm dev/shm
shm_mounted=1

./opencloud-gamepad >run/opencloud-pad-device &
pad_pid=$!
attempt=0
while [ "$attempt" -lt 32 ] && [ ! -s run/opencloud-pad-device ]; do
    attempt=$((attempt + 1))
    kill -0 "$pad_pid"
    sleep .25
done
pad_path=$(cat run/opencloud-pad-device)
case "$pad_path" in
    /dev/input/event[0-9]*) ;;
    *) echo "Controller did not become ready"; exit 1 ;;
esac
sed "s|OPENCLOUD_PAD_DEVICE|$pad_path|" etc/X11/opencloud.conf > run/opencloud.xorg.conf

chroot "$runtime" /bin/sh -c "xauth -f '$auth' add :97 . \"\$(mcookie)\" && chown opencloud:opencloud '$auth'"
export DISPLAY=:97 XAUTHORITY="$auth"
chroot "$runtime" /usr/lib/xorg/Xorg :97 vt3 -keeptty -nolisten tcp -nocursor \
    -auth "$auth" -config /run/opencloud.xorg.conf -logfile /run/opencloud-xorg.log &
x_pid=$!
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    [ ! -S tmp/.X11-unix/X97 ] || break
    kill -0 "$x_pid"
    sleep .25
done
[ -S tmp/.X11-unix/X97 ] || { echo "Framebuffer display did not start"; exit 1; }

pulse_dir=/run/opencloud-pulse
if [ -S /run/pipewire-0 ]; then
    touch run/pipewire-0
    mount --bind /run/pipewire-0 run/pipewire-0
    pulse_mounted=1
    install -d -m 755 ".$pulse_dir"
    chroot "$runtime" /usr/bin/env XDG_RUNTIME_DIR="$pulse_dir" PIPEWIRE_RUNTIME_DIR=/run /usr/bin/pipewire-pulse &
    audio_pid=$!
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        [ ! -S ".$pulse_dir/pulse/native" ] || break
        kill -0 "$audio_pid"
        sleep .2
    done
    if [ -S ".$pulse_dir/pulse/native" ]; then
        chmod 755 ".$pulse_dir/pulse"
        export PULSE_SERVER="unix:$pulse_dir/pulse/native"
    fi
fi

chroot "$runtime" /usr/sbin/runuser -u opencloud -- /usr/bin/matchbox-window-manager -use_titlebar no &
wm_pid=$!
chroot "$runtime" /usr/sbin/runuser -u opencloud -- /usr/bin/env MOZ_ACCESSIBILITY_ATSPI=0 \
    /usr/bin/firefox-esr --no-remote --profile /home/opencloud/profile --kiosk "$url" &
browser_pid=$!
while kill -0 "$browser_pid" 2>/dev/null && kill -0 "$pad_pid" 2>/dev/null && kill -0 "$x_pid" 2>/dev/null; do
    sleep .25
done

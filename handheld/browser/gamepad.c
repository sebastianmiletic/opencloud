#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <linux/uinput.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static const char keyboard_name[] = "OpenCloud Gamepad Keyboard";
static const unsigned short button_keys[] = {
    [BTN_SOUTH] = KEY_ENTER,
    [BTN_EAST] = KEY_BACK,
    [BTN_NORTH] = KEY_F2,
    [BTN_WEST] = KEY_SPACE,
    [BTN_TL] = KEY_PAGEUP,
    [BTN_TR] = KEY_PAGEDOWN,
    [BTN_THUMBR] = KEY_PLAYPAUSE
};
static const unsigned short axis_keys[][2] = {
    [ABS_X] = {KEY_LEFT, KEY_RIGHT},
    [ABS_Y] = {KEY_UP, KEY_DOWN},
    [ABS_RX] = {KEY_LEFT, KEY_RIGHT},
    [ABS_RY] = {KEY_UP, KEY_DOWN},
    [ABS_HAT0X] = {KEY_LEFT, KEY_RIGHT},
    [ABS_HAT0Y] = {KEY_UP, KEY_DOWN}
};

static int find_input(const char *label, char *path, size_t capacity)
{
    DIR *directory = opendir("/dev/input");
    if (!directory) return -1;
    int result = -1;
    struct dirent *entry;
    while ((entry = readdir(directory)) != NULL) {
        if (strncmp(entry->d_name, "event", 5) != 0) continue;
        if (snprintf(path, capacity, "/dev/input/%s", entry->d_name) >= (int)capacity) continue;
        int device = open(path, O_RDONLY | O_CLOEXEC);
        if (device < 0) continue;
        char name[128] = {0};
        if (ioctl(device, EVIOCGNAME(sizeof(name)), name) >= 0 && strcmp(label, name) == 0) {
            result = device;
            break;
        }
        close(device);
    }
    closedir(directory);
    return result;
}

static void send_key(int keyboard, unsigned short key, int value)
{
    struct input_event events[] = {
        {.type = EV_KEY, .code = key, .value = value},
        {.type = EV_SYN, .code = SYN_REPORT}
    };
    if (write(keyboard, events, sizeof(events)) != sizeof(events)) {
        perror("uinput write");
        exit(EXIT_FAILURE);
    }
}

static int create_keyboard(void)
{
    int fd = open("/dev/uinput", O_WRONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    if (ioctl(fd, UI_SET_EVBIT, EV_KEY) < 0 ||
        ioctl(fd, UI_SET_EVBIT, EV_REP) < 0) goto failed;
    for (size_t i = 0; i < sizeof(button_keys) / sizeof(*button_keys); i++) {
        if (button_keys[i] && ioctl(fd, UI_SET_KEYBIT, button_keys[i]) < 0) goto failed;
    }
    for (size_t i = 0; i < sizeof(axis_keys) / sizeof(*axis_keys); i++) {
        if (axis_keys[i][0] &&
            (ioctl(fd, UI_SET_KEYBIT, axis_keys[i][0]) < 0 ||
             ioctl(fd, UI_SET_KEYBIT, axis_keys[i][1]) < 0)) goto failed;
    }
    /* Use the original uinput ABI for the muOS 4.9 kernel. */
    struct uinput_user_dev device = { .id = {.bustype = BUS_VIRTUAL, .vendor = 0x4f43, .product = 1} };
    memcpy(device.name, keyboard_name, sizeof(keyboard_name));
    if (write(fd, &device, sizeof(device)) != sizeof(device) || ioctl(fd, UI_DEV_CREATE) < 0) goto failed;
    return fd;

failed:
    close(fd);
    return -1;
}

int main(void)
{
    char path[300];
    const int physical = find_input("muOS-Keys", path, sizeof(path));
    if (physical < 0) {
        fputs("muOS controller input is missing\n", stderr);
        return EXIT_FAILURE;
    }
    const int keyboard = create_keyboard();
    if (keyboard < 0) {
        perror("create controller keyboard");
        return EXIT_FAILURE;
    }
    int virtual_device = -1;
    for (int i = 0; i < 120 && virtual_device < 0; i++) {
        virtual_device = find_input(keyboard_name, path, sizeof(path));
        if (virtual_device < 0) usleep(50000);
    }
    if (virtual_device < 0) {
        fputs("Virtual keyboard is missing\n", stderr);
        return EXIT_FAILURE;
    }
    close(virtual_device);
    puts(path);
    fflush(stdout);

    int axis_state[sizeof(axis_keys) / sizeof(*axis_keys)] = {0};
    int held[KEY_MAX + 1] = {0};
    bool start = false;
    bool select = false;
    struct input_event event;
    for (;;) {
        const ssize_t size = read(physical, &event, sizeof(event));
        if (size < 0 && errno == EINTR) continue;
        if (size != sizeof(event)) return EXIT_FAILURE;

        if (event.type == EV_KEY) {
            if (event.code == BTN_START) start = event.value != 0;
            if (event.code == BTN_SELECT) select = event.value != 0;
            if (start && select) return EXIT_SUCCESS;
            if (event.code < sizeof(button_keys) / sizeof(*button_keys) && button_keys[event.code] && event.value != 2) {
                send_key(keyboard, button_keys[event.code], event.value);
            }
        } else if (event.type == EV_ABS && event.code < sizeof(axis_state) / sizeof(*axis_state) && axis_keys[event.code][0]) {
            const bool hat = event.code == ABS_HAT0X || event.code == ABS_HAT0Y;
            const int old = axis_state[event.code];
            const int threshold = hat ? 0 : old == 0 ? 15000 : 9500;
            const int next = (event.value > threshold) - (event.value < -threshold);
            if (old == next) continue;
            if (old != 0) {
                const unsigned short key = axis_keys[event.code][old > 0];
                if (--held[key] == 0) send_key(keyboard, key, 0);
            }
            if (next != 0) {
                const unsigned short key = axis_keys[event.code][next > 0];
                if (++held[key] == 1) send_key(keyboard, key, 1);
            }
            axis_state[event.code] = next;
        }
    }
}

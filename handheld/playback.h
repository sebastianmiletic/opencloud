#pragma once
#include <SDL.h>
#include <sys/types.h>

enum { VIDEO_WIDTH = 640, VIDEO_HEIGHT = 360, VIDEO_FPS = 24 };
typedef struct {
    pid_t child;
    int video, audio, live, paused, frames, resume, reaped;
    size_t partial;
    unsigned char *pixels;
    SDL_Texture *texture;
    SDL_AudioDeviceID device;
    Uint64 next_frame, last_frame;
    char url[4096];
} Player;

int player_start(Player *, SDL_Renderer *, const char *, int live, int resume);
int player_tick(Player *);
void player_pause(Player *);
void player_stop(Player *);

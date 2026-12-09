#pragma once
#include <SDL.h>
#include <sys/types.h>
#include "audio-output.h"

enum { VIDEO_WIDTH = 640, VIDEO_HEIGHT = 360, VIDEO_QUEUE = 18 };
typedef struct {
    pid_t child;
    int video, audio, live, paused, frames, resume, reaped, fps;
    unsigned char *pixels;
    SDL_Texture *texture;
    AudioOutput output;
    SDL_Thread *reader;
    SDL_mutex *queue_lock;
    SDL_atomic_t stop, result, video_eof, audio_seen, audio_bytes;
    int head, queued, buffering, rebuffers, underruns, dropped;
    Uint64 clock_base, last_frame;
    int clock_frame, clock_audio;
    char url[4096];
} Player;

int player_start(Player *, SDL_Renderer *, const char *, int live, int resume);
int player_tick(Player *);
int player_position(const Player *);
void player_pause(Player *);
void player_stop(Player *);

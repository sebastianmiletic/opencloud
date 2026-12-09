#pragma once
#include <SDL.h>

typedef struct {
    SDL_AudioDeviceID sdl;
    struct NativeAudio *native;
} AudioOutput;

int audio_open(AudioOutput *);
void audio_close(AudioOutput *);
int audio_enabled(const AudioOutput *);
const char *audio_driver(const AudioOutput *);
unsigned audio_queued(const AudioOutput *);
int audio_enqueue(AudioOutput *, const void *, unsigned);
void audio_pause(AudioOutput *, int);
void audio_finish(AudioOutput *);
int audio_xruns(const AudioOutput *);

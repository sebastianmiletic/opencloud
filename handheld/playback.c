#define _POSIX_C_SOURCE 200809L
#include "playback.h"
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
static const size_t frame_bytes = VIDEO_WIDTH * VIDEO_HEIGHT * 3 / 2;

void player_stop(Player *p) {
    if (p->child > 0) {
        if (!p->reaped) {
            kill(p->child, SIGKILL);
            while (waitpid(p->child, NULL, 0) < 0 && errno == EINTR) {}
        }
        close(p->video);
        close(p->audio);
    }
    if (p->device) SDL_CloseAudioDevice(p->device);
    SDL_DestroyTexture(p->texture);
    free(p->pixels);
    memset(p, 0, sizeof(*p));
}

int player_start(Player *p, SDL_Renderer *r, const char *url, int live, int resume) {
    char source[sizeof(p->url)], seek[24];
    snprintf(source, sizeof(source), "%s", url);
    player_stop(p);
    const char *ff = getenv("OPENCLOUD_FFMPEG");
    if (!ff) ff = "ffmpeg";
    int v[2], a[2];
    if (pipe(v) < 0) return 0;
    if (pipe(a) < 0) { close(v[0]); close(v[1]); return 0; }
    // High-numbered child descriptors avoid collisions with SDL's open files.
    const int video_out = 90, audio_out = 91;
    posix_spawn_file_actions_t files;
    posix_spawn_file_actions_init(&files);
    posix_spawn_file_actions_adddup2(&files, v[1], video_out);
    posix_spawn_file_actions_adddup2(&files, a[1], audio_out);
    for (int i = 0; i < 2; ++i) {
        posix_spawn_file_actions_addclose(&files, v[i]);
        posix_spawn_file_actions_addclose(&files, a[i]);
    }
    snprintf(seek, sizeof(seek), "%d", resume > 0 && !live ? resume : 0);
    char *args[] = {(char *)ff, "-nostdin", "-hide_banner", "-loglevel", "error",
        "-threads", "2", "-filter_threads", "1", "-rw_timeout", "12000000",
        "-protocol_whitelist", (strncmp(source,"https://",8) && strncmp(source,"http://",7)) ? "file,pipe" : "https,http,tls,tcp,crypto,pipe",
        "-analyzeduration", "2000000", "-probesize", "1000000", "-ss", seek, "-i", source,
        "-map", "0:a:0?", "-vn", "-ac", "2", "-ar", "48000", "-f", "s16le", "pipe:91",
        "-map", "0:v:0", "-an", "-vf", "fps=24,scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1",
        "-threads", "1", "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:90", NULL};
    if (resume<=0 || live) {
        for (int i=0;args[i];++i) if (!strcmp(args[i],"-ss")) {
            int j=i;
            do { args[j]=args[j+2]; } while (args[j++]);
            break;
        }
    }
    int error = posix_spawnp(&p->child, ff, &files, NULL, args, environ);
    posix_spawn_file_actions_destroy(&files);
    close(v[1]); close(a[1]);
    if (error) { close(v[0]); close(a[0]); p->child = 0; return 0; }
    p->video = v[0]; p->audio = a[0];
    fcntl(p->video, F_SETFL, O_NONBLOCK); fcntl(p->audio, F_SETFL, O_NONBLOCK);
    p->pixels = malloc(frame_bytes);
    p->texture = SDL_CreateTexture(r, SDL_PIXELFORMAT_IYUV, SDL_TEXTUREACCESS_STREAMING, VIDEO_WIDTH, VIDEO_HEIGHT);
    if (!p->pixels || !p->texture) { player_stop(p); return 0; }
    SDL_AudioSpec want = {.freq = 48000, .format = AUDIO_S16LSB, .channels = 2, .samples = 1024};
    p->device = SDL_OpenAudioDevice(NULL, 0, &want, NULL, 0);
    snprintf(p->url, sizeof(p->url), "%s", source);
    p->live = live; p->resume = resume; p->last_frame = SDL_GetTicks64();
    return 1;
}

void player_pause(Player *p) {
    if (!p->child) return;
    p->paused = !p->paused;
    if (p->device) SDL_PauseAudioDevice(p->device, p->paused);
    p->last_frame = p->next_frame = SDL_GetTicks64();
}

int player_tick(Player *p) {
    if (!p->child || p->paused) return 0;
    Uint64 now = SDL_GetTicks64();
    unsigned char chunk[8192];
    // Drain audio even on displays without an audio device.
    if (!p->device || SDL_GetQueuedAudioSize(p->device) < 24000) {
        ssize_t got = read(p->audio, chunk, sizeof(chunk));
        if (got > 0 && p->device) {
            SDL_QueueAudio(p->device, chunk, (Uint32)got);
            if (!p->frames) SDL_PauseAudioDevice(p->device, 0);
        }
    }
    if (now < p->next_frame) return 0;
    ssize_t got = read(p->video, p->pixels + p->partial, frame_bytes - p->partial);
    if (got == 0) {
        int status;
        if (waitpid(p->child,&status,WNOHANG)==p->child) {
            p->reaped=1;
            return WIFEXITED(status) && WEXITSTATUS(status)==0 && !p->live ? -2 : -1;
        }
    }
    if ((got < 0 && errno != EAGAIN && errno != EINTR) || now - p->last_frame > 18000) return -1;
    if (got == 0) return 0;
    if (got < 0) return 0;
    p->partial += (size_t)got;
    if (p->partial != frame_bytes) return 0;
    const int y = VIDEO_WIDTH * VIDEO_HEIGHT;
    SDL_UpdateYUVTexture(p->texture, NULL, p->pixels, VIDEO_WIDTH,
        p->pixels + y, VIDEO_WIDTH / 2, p->pixels + y * 5 / 4, VIDEO_WIDTH / 2);
    p->partial = 0;
    if (!p->frames && p->device) SDL_PauseAudioDevice(p->device, 0);
    ++p->frames;
    p->last_frame = now;
    p->next_frame = now + (p->frames % 3 == 0 ? 42 : p->frames % 3 == 1 ? 42 : 41);
    return 1;
}

#define _POSIX_C_SOURCE 200809L
#include "playback.h"
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <poll.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
static const size_t frame_bytes = VIDEO_WIDTH * VIDEO_HEIGHT * 3 / 2;

enum { AUDIO_RATE = 48000 * 2 * 2, AUDIO_BUFFER = AUDIO_RATE * 3 / 4,
       AUDIO_PREROLL = AUDIO_RATE * 2 / 5, VIDEO_PREROLL = 10 };

static int read_media(void *userdata) {
    Player *p = userdata;
    int video_eof = 0, audio_eof = 0;
    size_t partial = 0;
    unsigned char audio[8192];
    while (!SDL_AtomicGet(&p->stop)) {
        SDL_LockMutex(p->queue_lock);
        int room = p->queued < VIDEO_QUEUE;
        int slot = (p->head + p->queued) % VIDEO_QUEUE;
        SDL_UnlockMutex(p->queue_lock);
        int wants_audio = !audio_enabled(&p->output) || audio_queued(&p->output) < AUDIO_BUFFER;
        struct pollfd input[] = {
            { .fd = room && !video_eof ? p->video : -1, .events = POLLIN },
            { .fd = wants_audio && !audio_eof ? p->audio : -1, .events = POLLIN }
        };
        int ready = poll(input, 2, 12);
        if (ready < 0 && errno == EINTR) continue;
        if (ready < 0) break;
        if (input[0].revents & (POLLIN|POLLHUP|POLLERR)) {
            ssize_t size = read(p->video, p->pixels + (size_t)slot * frame_bytes + partial, frame_bytes - partial);
            if (!size) { video_eof = 1; SDL_AtomicSet(&p->video_eof, 1); }
            else if (size < 0 && errno != EAGAIN && errno != EINTR) break;
            else if (size > 0 && (partial += (size_t)size) == frame_bytes) {
                partial = 0;
                SDL_LockMutex(p->queue_lock);
                p->queued++;
                SDL_UnlockMutex(p->queue_lock);
            }
        }
        if (input[1].revents & (POLLIN|POLLHUP|POLLERR)) {
            ssize_t size = read(p->audio, audio, sizeof(audio));
            if (!size) { audio_eof = 1; audio_finish(&p->output); }
            else if (size < 0 && errno != EAGAIN && errno != EINTR) break;
            else if (size > 0 && audio_enqueue(&p->output, audio, (unsigned)size)) {
                SDL_AtomicAdd(&p->audio_bytes, (int)size);
                SDL_AtomicSet(&p->audio_seen, 1);
            }
        }
        if (video_eof && audio_eof) {
            int status;
            if (waitpid(p->child, &status, WNOHANG) == p->child) {
                p->reaped = 1;
                SDL_AtomicSet(&p->result, WIFEXITED(status) && WEXITSTATUS(status)==0 && !p->live ? 1 : -1);
                return 0;
            }
        }
    }
    SDL_AtomicSet(&p->result, -1);
    return 0;
}

void player_stop(Player *p) {
    SDL_AtomicSet(&p->stop, 1);
    if (p->reader) SDL_WaitThread(p->reader, NULL);
    if (p->frames) fprintf(stderr, "Playback: %d frames, %d late drops, %d rebuffers, %d audio underruns (%s)\n",
        p->frames, p->dropped, p->rebuffers, SDL_max(p->underruns, audio_xruns(&p->output)), audio_driver(&p->output));
    if (p->child > 0) {
        if (!p->reaped) {
            kill(p->child, SIGKILL);
            while (waitpid(p->child, NULL, 0) < 0 && errno == EINTR) {}
        }
        close(p->video);
        close(p->audio);
    }
    audio_close(&p->output);
    SDL_DestroyTexture(p->texture);
    if (p->queue_lock) SDL_DestroyMutex(p->queue_lock);
    free(p->pixels);
    memset(p, 0, sizeof(*p));
}

int player_start(Player *p, SDL_Renderer *r, const char *url, int live, int resume) {
    char source[sizeof(p->url)], seek[24], scale[200];
    snprintf(source, sizeof(source), "%s", url);
    player_stop(p);
    p->fps = live ? 30 : 24;
    snprintf(scale, sizeof(scale), "fps=%d,scale=640:360:force_original_aspect_ratio=decrease:"
        "force_divisible_by=2,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1", p->fps);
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
        "-map", "0:v:0", "-an", "-vf", scale,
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
    p->pixels = malloc(frame_bytes * VIDEO_QUEUE);
    p->queue_lock = SDL_CreateMutex();
    p->texture = SDL_CreateTexture(r, SDL_PIXELFORMAT_IYUV, SDL_TEXTUREACCESS_STREAMING, VIDEO_WIDTH, VIDEO_HEIGHT);
    if (!p->pixels || !p->texture || !p->queue_lock) { player_stop(p); return 0; }
    if (!audio_open(&p->output)) fprintf(stderr, "OpenCloud audio device unavailable: %s\n", SDL_GetError());
    snprintf(p->url, sizeof(p->url), "%s", source);
    p->live = live; p->resume = resume; p->last_frame = SDL_GetTicks64();
    p->buffering = 1;
    p->reader = SDL_CreateThread(read_media, "decode-pipes", p);
    if (!p->reader) { player_stop(p); return 0; }
    return 1;
}

int player_position(const Player *p) {
    return p->resume + (p->fps ? p->frames / p->fps : 0);
}

static int played_audio(Player *p, Uint32 queued) {
    return (int)((unsigned int)SDL_AtomicGet(&p->audio_bytes) - queued);
}

static void start_clock(Player *p, Uint64 now, Uint32 audio) {
    p->clock_frame = p->frames;
    p->clock_audio = played_audio(p, audio);
    p->clock_base = now;
    p->last_frame = now;
}

void player_pause(Player *p) {
    if (!p->child) return;
    p->paused = !p->paused;
    audio_pause(&p->output, p->paused || p->buffering);
    start_clock(p, SDL_GetTicks64(), audio_queued(&p->output));
}

int player_tick(Player *p) {
    if (!p->child || p->paused) return 0;
    Uint64 now = SDL_GetTicks64();
    Uint32 audio = audio_queued(&p->output);
    int has_audio = SDL_AtomicGet(&p->audio_seen);
    int result = SDL_AtomicGet(&p->result);
    int video_eof = SDL_AtomicGet(&p->video_eof);
    SDL_LockMutex(p->queue_lock);
    if (!p->queued && result) {
        SDL_UnlockMutex(p->queue_lock);
        return result == 1 && !audio ? -2 : result < 0 ? -1 : 0;
    }
    if (now - p->last_frame > 20000) {
        fprintf(stderr, "Playback timed out with %d video frames and %u audio bytes buffered\n", p->queued, audio);
        SDL_UnlockMutex(p->queue_lock);
        return -1;
    }
    if (p->buffering) {
        if (!p->queued || (!result && !video_eof && p->queued < VIDEO_QUEUE && audio < AUDIO_BUFFER &&
            (p->queued < VIDEO_PREROLL || (audio_enabled(&p->output) && audio < AUDIO_PREROLL)))) {
            SDL_UnlockMutex(p->queue_lock);
            return 0;
        }
        start_clock(p, now, audio);
        p->buffering = 0;
        audio_pause(&p->output, 0);
    }
    Uint64 elapsed = now - p->clock_base;
    if (has_audio && (!result || audio)) {
        Uint64 audio_time = (Uint64)SDL_max(0, played_audio(p, audio) - p->clock_audio) * 1000 / AUDIO_RATE;
        // SDL reports PCM handed to the driver in bursts, not samples heard.
        // Follow gradual drift without displaying an entire audio period at once.
        elapsed = SDL_min(elapsed + 12, SDL_max(elapsed > 65 ? elapsed - 65 : 0, audio_time));
    }
    int due = p->clock_frame + (int)(elapsed * p->fps / 1000);
    if (video_eof && !p->queued) { SDL_UnlockMutex(p->queue_lock); return 0; }
    // Allow the reader one scheduling interval to observe EOF before treating an
    // empty video queue as a network stall. Audio exhaustion still pauses both.
    if ((!result && has_audio && !audio) || (due >= p->frames && !p->queued &&
        now - p->last_frame > 2 * 1000 / (Uint64)p->fps)) {
        if (!result && has_audio && !audio) p->underruns++;
        p->buffering = 1; p->rebuffers++;
        audio_pause(&p->output, 1);
        SDL_UnlockMutex(p->queue_lock);
        return 1;
    }
    if (due < p->frames || !p->queued) {
        SDL_UnlockMutex(p->queue_lock);
        return 0;
    }
    // Catch up to the audio clock if a render missed more than one frame.
    int skip = SDL_min(p->queued - 1, SDL_max(0, due - p->frames - 1));
    p->head = (p->head + skip) % VIDEO_QUEUE;
    p->queued -= skip + 1;
    const unsigned char *pixels = p->pixels + (size_t)p->head * frame_bytes;
    const int y = VIDEO_WIDTH * VIDEO_HEIGHT;
    SDL_UpdateYUVTexture(p->texture, NULL, pixels, VIDEO_WIDTH,
        pixels + y, VIDEO_WIDTH / 2, pixels + y * 5 / 4, VIDEO_WIDTH / 2);
    p->head = (p->head + 1) % VIDEO_QUEUE;
    p->frames += skip + 1;
    p->dropped += skip;
    p->last_frame = now;
    SDL_UnlockMutex(p->queue_lock);
    return 1;
}

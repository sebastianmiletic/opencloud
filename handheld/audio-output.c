#include "audio-output.h"
#include <stdlib.h>
#include <string.h>

#ifdef OPENCLOUD_PIPEWIRE
#include <pipewire/pipewire.h>
#include <spa/param/audio/format-utils.h>

enum { PCM_SIZE = 256 * 1024, PCM_MASK = PCM_SIZE - 1, PCM_STRIDE = 4 };
struct NativeAudio {
    struct pw_thread_loop *loop;
    struct pw_stream *stream;
    SDL_atomic_t write_at, read_at, paused, ready, underruns, finished;
    unsigned char pcm[PCM_SIZE];
};

static void fill_audio(void *userdata) {
    struct NativeAudio *audio = userdata;
    struct pw_buffer *buffer = pw_stream_dequeue_buffer(audio->stream);
    if (!buffer) return;
    if (!buffer->buffer->n_datas) { pw_stream_queue_buffer(audio->stream, buffer); return; }
    struct spa_data *data = &buffer->buffer->datas[0];
    if (!data->data || !data->chunk) {
        pw_stream_queue_buffer(audio->stream, buffer);
        return;
    }
    unsigned frames = data->maxsize / PCM_STRIDE;
    if (buffer->requested && buffer->requested < frames) frames = (unsigned)buffer->requested;
    unsigned size = frames * PCM_STRIDE, copied = 0;
    if (!SDL_AtomicGet(&audio->paused)) {
        unsigned read = (unsigned)SDL_AtomicGet(&audio->read_at);
        unsigned write = (unsigned)SDL_AtomicGet(&audio->write_at);
        copied = SDL_min((write - read) & PCM_MASK, size);
        unsigned first = SDL_min(PCM_SIZE - read, copied);
        memcpy(data->data, audio->pcm + read, first);
        memcpy((unsigned char *)data->data + first, audio->pcm, copied - first);
        SDL_AtomicSet(&audio->read_at, (int)((read + copied) & PCM_MASK));
        if (copied < size && !SDL_AtomicGet(&audio->finished)) SDL_AtomicIncRef(&audio->underruns);
    }
    memset((unsigned char *)data->data + copied, 0, size - copied);
    data->chunk->offset = 0;
    data->chunk->stride = PCM_STRIDE;
    data->chunk->size = size;
    pw_stream_queue_buffer(audio->stream, buffer);
}

static void audio_state(void *userdata, enum pw_stream_state old, enum pw_stream_state state, const char *error) {
    (void)old;
    (void)error;
    struct NativeAudio *audio = userdata;
    SDL_AtomicSet(&audio->ready, state >= PW_STREAM_STATE_PAUSED ? 1 : state == PW_STREAM_STATE_ERROR ? -1 : 0);
}

static const struct pw_stream_events events = {
    .version = PW_VERSION_STREAM_EVENTS, .state_changed = audio_state, .process = fill_audio
};

static void destroy_native(struct NativeAudio *audio) {
    if (audio->loop) pw_thread_loop_stop(audio->loop);
    if (audio->stream) pw_stream_destroy(audio->stream);
    if (audio->loop) pw_thread_loop_destroy(audio->loop);
    free(audio);
}

static struct NativeAudio *open_native(void) {
    struct NativeAudio *audio = calloc(1, sizeof(*audio));
    if (!audio) return NULL;
    SDL_AtomicSet(&audio->paused, 1);
    static int initialized;
    if (!initialized) { pw_init(NULL, NULL); initialized = 1; }
    audio->loop = pw_thread_loop_new("OpenCloud-audio", NULL);
    if (!audio->loop) { destroy_native(audio); return NULL; }
    audio->stream = pw_stream_new_simple(pw_thread_loop_get_loop(audio->loop), "OpenCloud",
        pw_properties_new(PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Playback",
            PW_KEY_MEDIA_ROLE, "Movie", PW_KEY_NODE_LATENCY, "4096/48000", NULL), &events, audio);
    if (!audio->stream) { destroy_native(audio); return NULL; }
    unsigned char bytes[256];
    struct spa_pod_builder builder = SPA_POD_BUILDER_INIT(bytes, sizeof(bytes));
    struct spa_audio_info_raw format = { .format = SPA_AUDIO_FORMAT_S16_LE, .rate = 48000, .channels = 2,
        .position = { SPA_AUDIO_CHANNEL_FL, SPA_AUDIO_CHANNEL_FR } };
    const struct spa_pod *params[] = { spa_format_audio_raw_build(&builder, SPA_PARAM_EnumFormat, &format) };
    if (pw_stream_connect(audio->stream, PW_DIRECTION_OUTPUT, PW_ID_ANY,
        PW_STREAM_FLAG_AUTOCONNECT|PW_STREAM_FLAG_MAP_BUFFERS|PW_STREAM_FLAG_RT_PROCESS, params, 1) < 0 ||
        pw_thread_loop_start(audio->loop) < 0) { destroy_native(audio); return NULL; }
    for (int tries = 0; tries < 100 && !SDL_AtomicGet(&audio->ready); tries++) SDL_Delay(10);
    if (SDL_AtomicGet(&audio->ready) != 1) { destroy_native(audio); return NULL; }
    return audio;
}
#endif

int audio_enabled(const AudioOutput *out) { return out->native || out->sdl; }
const char *audio_driver(const AudioOutput *out) {
    return out->native ? "pipewire" : out->sdl ? SDL_GetCurrentAudioDriver() : "no audio device";
}

int audio_open(AudioOutput *out) {
#ifdef OPENCLOUD_PIPEWIRE
    out->native = open_native();
    if (out->native) return 1;
#endif
    const SDL_AudioSpec format = {.freq = 48000, .format = AUDIO_S16LSB, .channels = 2, .samples = 4096};
    out->sdl = SDL_OpenAudioDevice(NULL, 0, &format, NULL, 0);
    return audio_enabled(out);
}

unsigned audio_queued(const AudioOutput *out) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) {
        unsigned write = (unsigned)SDL_AtomicGet(&out->native->write_at);
        unsigned read = (unsigned)SDL_AtomicGet(&out->native->read_at);
        return (write - read) & PCM_MASK;
    }
#endif
    return out->sdl ? SDL_GetQueuedAudioSize(out->sdl) : 0;
}

int audio_enqueue(AudioOutput *out, const void *data, unsigned size) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) {
        unsigned write = (unsigned)SDL_AtomicGet(&out->native->write_at);
        if (size >= PCM_SIZE - audio_queued(out)) return 0;
        unsigned first = SDL_min(PCM_SIZE - write, size);
        memcpy(out->native->pcm + write, data, first);
        memcpy(out->native->pcm, (const unsigned char *)data + first, size - first);
        SDL_AtomicSet(&out->native->write_at, (int)((write + size) & PCM_MASK));
        return 1;
    }
#endif
    return out->sdl && SDL_QueueAudio(out->sdl, data, size) == 0;
}

void audio_pause(AudioOutput *out, int paused) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) { SDL_AtomicSet(&out->native->paused, paused); return; }
#endif
    if (out->sdl) SDL_PauseAudioDevice(out->sdl, paused);
}

void audio_finish(AudioOutput *out) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) SDL_AtomicSet(&out->native->finished, 1);
#else
    (void)out;
#endif
}

int audio_xruns(const AudioOutput *out) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) return SDL_AtomicGet(&out->native->underruns);
#else
    (void)out;
#endif
    return 0;
}

void audio_close(AudioOutput *out) {
#ifdef OPENCLOUD_PIPEWIRE
    if (out->native) destroy_native(out->native);
#endif
    if (out->sdl) SDL_CloseAudioDevice(out->sdl);
}

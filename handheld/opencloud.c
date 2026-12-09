#define _POSIX_C_SOURCE 200809L
#include <SDL.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#define STBI_ONLY_JPEG
#define STBI_MAX_DIMENSIONS 1600
#define STB_IMAGE_IMPLEMENTATION
#include "vendor/stb_image.h"
#define STB_TRUETYPE_IMPLEMENTATION
#include "vendor/stb_truetype.h"
#include "playback.h"

extern char **environ;
enum { WIDTH=640, HEIGHT=480, ROWS=24, BODY=32768, ART=5 };
enum { UP, DOWN, LEFT, RIGHT, OK, BACK, SEARCH, SAVE, NEXT, PREVIOUS, EXIT };
typedef struct { char kind[16], id[32], title[320], meta[80], cover[256], background[256], extra[352], flag[8]; } Item;
typedef struct { SDL_Texture *atlas; stbtt_bakedchar glyphs[224]; int height; } Font;
typedef struct { char query[4600]; int epoch, source; } Request;
typedef struct { int epoch; char body[BODY]; } Response;
typedef struct { int epoch, slot; char url[256]; } PictureJob;
typedef struct { int epoch, slot, w, h; unsigned char *pixels; } Picture;
typedef struct { char key[80]; int position; } Resume;

enum { HOME, SPORTS, FIND, SAVED, TAB_COUNT };
enum { FETCH_LIST, FETCH_PLAY, FETCH_ART, ACCOUNT, ACCOUNT_PROGRESS, ACCOUNT_LOGOUT, ACCOUNT_LIBRARY };
static const char *tabs[] = {"Home","Sports","Search","Saved"};
static const char *routes[] = {"home","sports","search","library"};
static const char *leagues[] = {"soccer","nba","wnba","nfl","nhl","mlb"};
static const char *league_names[] = {"Football","NBA","WNBA","NFL","NHL","MLB"};
static const char *sport_pages[] = {"sports","standings","highlights"};
static const char *sport_labels[] = {"Games","Standings","Highlights"};
static const char *keys = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
static SDL_Renderer *renderer;
static Font fonts[5];
static SDL_Texture *images[ART];
static int widths[ART], heights[ART];
static SDL_Thread *network, *artwork;
static PictureJob pending_art[ART];
static int art_jobs, art_next;
static Uint32 events;
static Item rows[ROWS], catalog[ROWS], detail, chosen, saved[48];
static Item cloud_saved[12], cloud_resume[10];
static int cloud_count, cloud_resumes, saved_mode, saved_offset, signed_in, resume_override;
static int account_loaded, account_retry;
static Uint64 account_retry_at;
static char refresh_token[4097], account_name[92], pair_code[9], pair_key[65], account_file[640];
static Resume history[96];
static Player player;
static int count, catalog_count, saves, resumes, focus, top, page, epoch, league, screen, home_index, sport_page;
static int keyboard, keypos, loading, dirty=1, done, season, result_top, playing, attempted_preview, library;
static Uint64 control_until, last_press, poll_after;
static int held=-1;
static char status[130], overview[512], query[73], media_key[80];
static char video_sources[4][4096];
static int video_count, video_next;
static const char *api, *frame_file, *state_file;
static FILE *controls;
static SDL_Rect hit[40];
static int actions[40], hit_count;
enum { BROWSE, DETAILS, EPISODES };
enum { NAV=100, TILE=120, KEY=150, FEATURE=195, LIBRARY, FILTER, PLAY, SPORT_MODE, COLLECTION, CONTINUE, SIGN_IN };

static int min(int a,int b) { return a < b ? a : b; }
static int max(int a,int b) { return a > b ? a : b; }
static int wrap(int index,int n) { return n ? (index+n)%n : 0; }
static void copy(char *out,size_t cap,const char *value) { snprintf(out,cap,"%s",value); }
static SDL_Rect rect(int x,int y,int w,int h) { return (SDL_Rect){x,y,w,h}; }
static void fill(SDL_Rect box, Uint8 r, Uint8 g, Uint8 b, Uint8 a) {
    SDL_SetRenderDrawColor(renderer,r,g,b,a); SDL_RenderFillRect(renderer,&box);
}
static void rounded(SDL_Rect box,int radius,SDL_Color color,SDL_Texture *texture,SDL_FRect uv) {
    SDL_Vertex points[25];
    int indices[72], n=0;
    points[0]=(SDL_Vertex){{box.x+box.w*.5f,box.y+box.h*.5f},color,{uv.x+uv.w*.5f,uv.y+uv.h*.5f}};
    for (int corner=0;corner<4;corner++) {
        int cx=corner==0 || corner==3 ? box.x+box.w-radius : box.x+radius;
        int cy=corner<2 ? box.y+box.h-radius : box.y+radius;
        for (int i=0;i<6;i++) {
            float angle=(corner+i/5.f)*1.5707963268f;
            float x=cx+cosf(angle)*radius, y=cy+sinf(angle)*radius;
            points[++n]=(SDL_Vertex){{x,y},color,{uv.x+uv.w*(x-box.x)/box.w,uv.y+uv.h*(y-box.y)/box.h}};
            indices[(n-1)*3]=0; indices[(n-1)*3+1]=n; indices[(n-1)*3+2]=n==24 ? 1 : n+1;
        }
    }
    SDL_RenderGeometry(renderer,texture,points,n+1,indices,n*3);
}
static void pill(SDL_Rect box,int radius,Uint8 r,Uint8 g,Uint8 b,Uint8 a) {
    rounded(box,radius,(SDL_Color){r,g,b,a},NULL,(SDL_FRect){0});
}
static void outline(SDL_Rect box) {
    pill(rect(box.x-2,box.y-2,box.w+4,box.h+4),13,235,244,255,255);
    pill(box,11,44,58,81,255);
}
static void button(SDL_Rect box,int action) {
    if (hit_count < 40) { hit[hit_count]=box; actions[hit_count++]=action; }
}
static unsigned next_codepoint(const unsigned char **p) {
    unsigned c=*(*p)++;
    if (c<128) return c;
    if ((c&0xe0)==0xc0 && **p) { unsigned low=*(*p)++; return ((c&31)<<6)|(low&63); }
    while ((**p&0xc0)==0x80) ++*p;
    return '?';
}
static int text(int font,const char *value,int x,int y,int limit,Uint8 shade) {
    Font *f=&fonts[font]; float dx=(float)x, dy=(float)(y+f->height);
    SDL_SetTextureColorMod(f->atlas,shade,shade,shade);
    for (const unsigned char *p=(const unsigned char *)value; *p;) {
        unsigned c=next_codepoint(&p);
        if (c<32 || c>255) c='?';
        const stbtt_bakedchar *g=&f->glyphs[c-32];
        if (dx+g->xadvance>x+limit) break;
        stbtt_aligned_quad q;
        stbtt_GetBakedQuad(f->glyphs,512,512,c-32,&dx,&dy,&q,1);
        SDL_Rect src=rect(g->x0,g->y0,g->x1-g->x0,g->y1-g->y0);
        SDL_Rect dst=rect((int)q.x0,(int)q.y0,src.w,src.h);
        SDL_RenderCopy(renderer,f->atlas,&src,&dst);
    }
    return (int)dx;
}
static void paragraph(const char *value,int x,int y,int width) {
    char buffer[512]; copy(buffer,sizeof(buffer),value);
    char *save=NULL; int used=0, row=0;
    for (char *word=strtok_r(buffer," ",&save);word && row<3;word=strtok_r(NULL," ",&save)) {
        int estimate=(int)strlen(word)*8+6;
        if (used && used+estimate>width) { used=0; ++row; }
        if (row==3) break;
        used=text(1,word,x+used,y+row*22,width-used,204)-x+5;
    }
}
static void cover(int slot,SDL_Rect dst) {
    SDL_Texture *image=images[slot];
    if (!image) { if (slot) pill(dst,10,30,36,47,255); else fill(dst,30,36,47,255); return; }
    int w=widths[slot],h=heights[slot];
    SDL_Rect src=rect(0,0,w,h);
    if (w*dst.h>h*dst.w) { src.w=h*dst.w/dst.h; src.x=(w-src.w)/2; }
    else { src.h=w*dst.h/dst.w; src.y=(h-src.h)/2; }
    if (slot) rounded(dst,10,(SDL_Color){255,255,255,255},image,(SDL_FRect){src.x/(float)w,src.y/(float)h,src.w/(float)w,src.h/(float)h});
    else SDL_RenderCopy(renderer,image,&src,&dst);
}
static int load_font_range(const char *path,int first,int last) {
    FILE *file=fopen(path,"rb");
    if (!file) return 0;
    if (fseek(file,0,SEEK_END)!=0) { fclose(file); return 0; }
    long size=ftell(file);
    if (size<1 || size>2000000) { fclose(file); return 0; }
    rewind(file);
    unsigned char *ttf=malloc((size_t)size), *alpha=malloc(512*512);
    if (!ttf || !alpha || fread(ttf,1,(size_t)size,file)!=(size_t)size) { fclose(file); free(alpha); free(ttf); return 0; }
    fclose(file);
    int sizes[]={15,18,23,36,25};
    for (int i=first;i<last;i++) {
        fonts[i].height=sizes[i];
        stbtt_BakeFontBitmap(ttf,0,(float)sizes[i],alpha,512,512,32,224,fonts[i].glyphs);
        SDL_Surface *surface=SDL_CreateRGBSurfaceWithFormat(0,512,512,32,SDL_PIXELFORMAT_RGBA32);
        if (!surface) { free(alpha); free(ttf); return 0; }
        unsigned char *rgba=surface->pixels;
        for (int j=0;j<512*512;j++) { *rgba++=255; *rgba++=255; *rgba++=255; *rgba++=alpha[j]; }
        fonts[i].atlas=SDL_CreateTextureFromSurface(renderer,surface); SDL_FreeSurface(surface);
        if (!fonts[i].atlas) { free(alpha); free(ttf); return 0; }
        SDL_SetTextureBlendMode(fonts[i].atlas,SDL_BLENDMODE_BLEND);
    }
    free(ttf); free(alpha); return 1;
}
static int load_fonts(void) {
    return load_font_range("Inter.ttf",0,4) && load_font_range("Inter-Bold.ttf",4,5);
}
static int fetch(const char *url,unsigned char *data,size_t cap,const char *body) {
    int fds[2], input[2];
    if (pipe(fds)!=0) return 0;
    if (body && pipe(input)!=0) { close(fds[0]); close(fds[1]); return 0; }
    const char *protocols=!strncmp(url,"http://127.0.0.1:",17) ? "=http" : "=https";
    char *argv[]={"curl","-q","-fsS","--proto",(char *)protocols,"--connect-timeout","8","--max-time",
        body ? "35" : "14",body ? "--data-binary" : "--",body ? "@-" : (char *)url,body ? "--" : NULL,
        body ? (char *)url : NULL,NULL};
    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_adddup2(&actions,fds[1],STDOUT_FILENO);
    posix_spawn_file_actions_addclose(&actions,fds[0]);
    posix_spawn_file_actions_addclose(&actions,fds[1]);
    if (body) {
        posix_spawn_file_actions_adddup2(&actions,input[0],STDIN_FILENO);
        posix_spawn_file_actions_addclose(&actions,input[0]);
        posix_spawn_file_actions_addclose(&actions,input[1]);
    }
    pid_t pid;
    int error=posix_spawnp(&pid,"curl",&actions,NULL,argv,environ);
    posix_spawn_file_actions_destroy(&actions);
    close(fds[1]);
    if (body) {
        close(input[0]);
        if (!error) {
            size_t remaining=strlen(body);
            while (remaining) {
                ssize_t wrote=write(input[1],body,remaining);
                if (wrote<0 && errno==EINTR) continue;
                if (wrote<=0) break;
                body+=wrote; remaining-=(size_t)wrote;
            }
        }
        close(input[1]);
    }
    if (error) { close(fds[0]); return 0; }
    size_t len=0;
    while (len<cap-1) {
        ssize_t got=read(fds[0],data+len,cap-1-len);
        if (got<0 && errno==EINTR) continue;
        if (got<=0) break;
        len+=(size_t)got;
    }
    close(fds[0]);
    int status=0;
    while (waitpid(pid,&status,0)<0 && errno==EINTR) {}
    data[len]=0;
    return WIFEXITED(status) && WEXITSTATUS(status)==0 ? (int)len : 0;
}
static int get_data(void *ptr) {
    Request *req=ptr;
    Response *reply=calloc(1,sizeof(*reply));
    if (reply) {
        int account=req->source>=ACCOUNT;
        char url[800];
        if (account) snprintf(url,sizeof(url),"%s/api/handheld/account",api);
        else snprintf(url,sizeof(url),"%s/api/handheld?%.510s",api,req->query);
        reply->epoch=req->epoch;
        fetch(url,(unsigned char *)reply->body,sizeof(reply->body),account ? req->query : NULL);
        SDL_Event ev={.user={.type=events,.code=req->source,.data1=reply}};
        if (SDL_PushEvent(&ev)!=1) free(reply);
    }
    memset(req->query,0,sizeof(req->query)); free(req); return 0;
}
static int get_picture(void *ptr) {
    PictureJob *job=ptr;
    Picture *image=calloc(1,sizeof(*image));
    if (image) {
        unsigned char *raw=malloc(512*1024);
        int len=raw ? fetch(job->url,raw,512*1024,NULL) : 0;
        if (len) image->pixels=stbi_load_from_memory(raw,len,&image->w,&image->h,NULL,4);
        free(raw);
        image->epoch=job->epoch; image->slot=job->slot;
        SDL_Event ev={.user={.type=events,.code=2,.data1=image}};
        if (SDL_PushEvent(&ev)!=1) { stbi_image_free(image->pixels); free(image); }
    }
    free(job); return 0;
}
static void next_picture(void) {
    if (artwork || art_next>=art_jobs) return;
    PictureJob *job=malloc(sizeof(*job));
    if (!job) return;
    *job=pending_art[art_next++];
    artwork=SDL_CreateThread(get_picture,"art",job);
    if (!artwork) free(job);
}
static void queue_art(int slot,const char *url) {
    if (strncmp(url,"https://image.tmdb.org/t/p/",27) || art_jobs>=ART) return;
    PictureJob *job=&pending_art[art_jobs++];
    job->epoch=epoch; job->slot=slot; copy(job->url,sizeof(job->url),url);
}
static void redraw_art(void) {
    art_jobs=art_next=0;
    for (int i=0;i<ART;i++) { SDL_DestroyTexture(images[i]); images[i]=NULL; }
    if (screen!=BROWSE) queue_art(0,detail.background);
    else if (count && page!=SPORTS && page!=SAVED) {
        queue_art(0,rows[home_index].background);
        for (int i=0;i<4 && top+i<count;i++) {
            Item *item=&rows[top+i];
            queue_art(i+1,item->background[0] ? item->background : item->cover);
        }
    }
    next_picture();
}
static void request(const char *arguments,int source) {
    if (network) return;
    Request *req=calloc(1,sizeof(*req)); if (!req) return;
    req->epoch=++epoch; req->source=source; copy(req->query,sizeof(req->query),arguments);
    network=SDL_CreateThread(get_data,"network",req);
    if (!network) { free(req); copy(status,sizeof(status),"Could not start the request."); return; }
    loading=dirty=1;
    if (source<=FETCH_PLAY) copy(status,sizeof(status),source ? "Finding a playable feed..." : "Loading...");
}
static void parse_item(Item *item,char *row) {
    char *fields[]={item->kind,item->id,item->title,item->meta,item->cover,item->background,item->extra,item->flag};
    size_t sizes[]={sizeof(item->kind),sizeof(item->id),sizeof(item->title),sizeof(item->meta),
        sizeof(item->cover),sizeof(item->background),sizeof(item->extra),sizeof(item->flag)};
    memset(item,0,sizeof(*item));
    for (int i=0;i<8 && row;i++) {
        char *tab=strchr(row,'\t'); if (tab) *tab=0;
        copy(fields[i],sizes[i],row); row=tab ? tab+1 : NULL;
    }
}
static void store(void) {
    char path[640]; snprintf(path,sizeof(path),"%s.tmp",state_file);
    FILE *file=fopen(path,"wb");
    if (!file) return;
    fwrite(&saves,sizeof(saves),1,file); fwrite(saved,sizeof(saved[0]),(size_t)saves,file);
    fwrite(&resumes,sizeof(resumes),1,file); fwrite(history,sizeof(history[0]),(size_t)resumes,file);
    if (fclose(file)==0) rename(path,state_file);
}
static void restore(void) {
    FILE *f=fopen(state_file,"rb"); if (!f) return;
    int n;
    if (fread(&n,sizeof(n),1,f)==1 && n>=0 && n<=48 &&
        fread(saved,sizeof(saved[0]),(size_t)n,f)==(size_t)n) {
        saves=n;
        if (fread(&n,sizeof(n),1,f)==1 && n>=0 && n<=96 &&
            fread(history,sizeof(history[0]),(size_t)n,f)==(size_t)n) resumes=n;
    }
    fclose(f);
}
static void save_session(void) {
    if (!refresh_token[0]) { unlink(account_file); return; }
    char temp[660]; snprintf(temp,sizeof(temp),"%s.XXXXXX",account_file);
    int fd=mkstemp(temp);
    if (fd<0) return;
    FILE *file=fdopen(fd,"w");
    if (!file) { close(fd); unlink(temp); return; }
    int result=fprintf(file,"%s\n%s\n",refresh_token,account_name);
    if (fclose(file)==0 && result>0) rename(temp,account_file);
    else unlink(temp);
}
static void restore_session(void) {
    FILE *file=fopen(account_file,"r");
    if (!file) return;
    if (fgets(refresh_token,sizeof(refresh_token),file) && fgets(account_name,sizeof(account_name),file)) {
        refresh_token[strcspn(refresh_token,"\r\n")]=0;
        account_name[strcspn(account_name,"\r\n")]=0;
        signed_in=refresh_token[0]!=0;
    } else refresh_token[0]=0;
    fclose(file);
}
static void reset_account(void) {
    signed_in=cloud_count=cloud_resumes=saved_offset=0;
    account_loaded=account_retry=0; account_retry_at=0;
    memset(refresh_token,0,sizeof(refresh_token));
    account_name[0]=pair_code[0]=pair_key[0]=0;
    save_session();
}
static void account_snapshot(void) {
    if (page!=SAVED || screen!=BROWSE) return;
    Item *entries=signed_in ? (saved_mode ? cloud_saved : cloud_resume) : saved;
    count=signed_in ? (saved_mode ? cloud_count : cloud_resumes) : min(saves,ROWS);
    memcpy(rows,entries,(size_t)count*sizeof(*rows));
    top=min(top,max(0,count-1));
    focus=min(focus,max(1,count+1));
    ++epoch; redraw_art(); dirty=1;
}
static void account_request(const char *action,int source) {
    char args[4600];
    snprintf(args,sizeof(args),"%s&refresh=%s",action,refresh_token);
    request(args,source);
    memset(args,0,sizeof(args));
}
static void load_account(void) {
    char args[80]; snprintf(args,sizeof(args),"action=library&offset=%d",saved_offset);
    account_retry_at=0;
    account_request(args,ACCOUNT_LIBRARY);
}
static void check_pair(void) {
    char args[120];
    snprintf(args,sizeof(args),"action=check&code=%s&key=%s",pair_code,pair_key);
    request(args,ACCOUNT); poll_after=SDL_GetTicks64()+4500;
}
static void sign_action(void) {
    if (loading) return;
    if (signed_in) { account_request("action=logout",ACCOUNT_LOGOUT); return; }
    if (pair_code[0]) { check_pair(); return; }
    request("action=start",ACCOUNT);
}
static int resume_index(void) {
    for (int i=0;i<resumes;i++) if (!strcmp(history[i].key,media_key)) return i;
    return -1;
}
static void stop_video(int complete) {
    if (playing && player.child && !player.live && player.frames && media_key[0]) {
        int seconds=player_position(&player);
        if (signed_in && strncmp(media_key,"local:",6)) {
            char id[32], args[180]; int s=0,e=0;
            int tv=sscanf(media_key,"tv:%31[0-9]:%d:%d",id,&s,&e)==3;
            if ((tv || sscanf(media_key,"movie:%31[0-9]",id)==1) && seconds-player.resume>=3) {
                snprintf(args,sizeof(args),"action=progress&type=%s&id=%s&season=%d&episode=%d&start=%d&seconds=%d&ended=%d",
                    tv ? "tv" : "movie",id,s,e,player.resume,seconds,complete);
                account_request(args,ACCOUNT_PROGRESS);
            }
        } else {
            int i=resume_index();
            if (i<0 && resumes<96) { i=resumes++; copy(history[i].key,sizeof(history[i].key),media_key); }
            if (i>=0) { history[i].position=complete ? 0 : seconds; store(); }
        }
    }
    player_stop(&player); playing=0; dirty=1;
}
static void select_page(int tab) {
    if (loading) return;
    page=tab; screen=BROWSE; keyboard=0; focus=-1; library=0;
    count=top=home_index=0; status[0]=0; dirty=1; redraw_art();
    if (tab==FIND) { keyboard=1; keypos=0; return; }
    if (tab==SAVED) {
        saved_offset=0; account_snapshot();
        if (signed_in) { account_retry=0; load_account(); }
        return;
    }
    char params[128]; snprintf(params,sizeof(params),"action=%s&league=%s",tab==SPORTS ? sport_pages[sport_page] : routes[tab],leagues[league]);
    request(params,0);
}
static int nav, cache_home_index;
static void add_local_files(void) {
    DIR *directory=opendir("videos");
    if (!directory) return;
    struct dirent *entry;
    while (count<ROWS && (entry=readdir(directory))) {
        const char *name=entry->d_name, *extension=strrchr(name,'.');
        if (!extension || (strcmp(extension,".mp4") && strcmp(extension,".mkv") &&
            strcmp(extension,".webm") && strcmp(extension,".mov"))) continue;
        Item item={0};
        snprintf(item.extra,sizeof(item.extra),"videos/%s",name);
        struct stat info;
        if (lstat(item.extra,&info)!=0 || !S_ISREG(info.st_mode)) continue;
        copy(item.kind,sizeof(item.kind),"local"); copy(item.title,sizeof(item.title),name);
        copy(item.meta,sizeof(item.meta),"Local file"); rows[count++]=item;
    }
    closedir(directory);
}
static void show_library(void) {
    page=0; screen=BROWSE; count=top=home_index=0; focus=0; library=1;
    add_local_files();
    redraw_art(); request("action=library",0);
}
static void search(void) {
    if (!query[0]) return;
    char params[280]="action=search&q=";
    size_t len=strlen(params);
    for (size_t i=0; query[i] && len+4<sizeof(params); i++) {
        unsigned char c=(unsigned char)query[i];
        if (c>='A' && c<='Z') params[len++]=(char)c;
        else { snprintf(params+len,4,"%%%02X",c); len+=3; }
    }
    params[len]=0; keyboard=0; focus=0; top=count=home_index=0;
    request(params,0);
}
static void watch(Item item) {
    chosen=item;
    video_count=video_next=0;
    resume_override=0;
    char args[220];
    if (!strcmp(item.kind,"resume")) {
        char type[6]; int s,e,seconds;
        if (sscanf(item.extra,"%5[^/]/%d/%d/%d",type,&s,&e,&seconds)!=4) return;
        resume_override=max(0,seconds);
        if (!strcmp(type,"tv")) {
            snprintf(args,sizeof(args),"action=play&type=tv&id=%s&season=%d&episode=%d",item.id,s,e);
            snprintf(media_key,sizeof(media_key),"tv:%s:%d:%d",item.id,s,e);
        } else {
            snprintf(args,sizeof(args),"action=play&type=movie&id=%s",item.id);
            snprintf(media_key,sizeof(media_key),"movie:%s",item.id);
        }
    } else if (!strcmp(item.kind,"local")) {
        Uint32 hash=2166136261u;
        for (const unsigned char *p=(const unsigned char *)item.extra;*p;p++) hash=(hash^*p)*16777619u;
        snprintf(media_key,sizeof(media_key),"local:%08x",(unsigned)hash);
        int i=resume_index();
        if (player_start(&player,renderer,item.extra,0,i>=0 ? history[i].position : 0)) {
            playing=1; control_until=SDL_GetTicks64()+4500;
        } else copy(status,sizeof(status),"Could not start the local player.");
        return;
    } else if (!strcmp(item.kind,"highlight")) {
        media_key[0]=0;
        snprintf(args,sizeof(args),"action=play&type=highlight&id=%s",item.id);
    } else if (!strcmp(item.kind,"sport")) {
        if (strcmp(item.flag,"1")) { copy(status,sizeof(status),"Scoreboard only. No in-app live feed."); return; }
        snprintf(args,sizeof(args),"action=play&type=sport&id=%s&league=%s",item.id,item.extra);
    } else if (!strcmp(item.kind,"episode")) {
        snprintf(args,sizeof(args),"action=play&type=tv&id=%s&season=%d&episode=%s",detail.id,season,item.id);
        snprintf(media_key,sizeof(media_key),"tv:%s:%d:%s",detail.id,season,item.id);
    } else {
        snprintf(args,sizeof(args),"action=play&type=movie&id=%s",item.id);
        snprintf(media_key,sizeof(media_key),"movie:%s",item.id);
    }
    request(args,1);
}
static int start_next_feed(int live,int resume) {
    while (video_next<video_count) {
        if (player_start(&player,renderer,video_sources[video_next++],live,resume)) {
            playing=1; control_until=SDL_GetTicks64()+4500;
            return 1;
        }
    }
    return 0;
}
static void details(Item item) {
    memcpy(catalog,rows,(size_t)count*sizeof(*rows)); catalog_count=count;
    result_top=top; cache_home_index=home_index;
    detail=item; overview[0]=0; screen=DETAILS; focus=0; count=top=0; dirty=1;
    redraw_art();
    char args[128]; snprintf(args,sizeof(args),"action=details&type=%s&id=%s",item.kind,item.id);
    request(args,0);
}
static void open_season(Item item) {
    char args[140]; season=atoi(item.id);
    snprintf(args,sizeof(args),"action=episodes&type=tv&id=%s&season=%d",detail.id,season);
    screen=EPISODES; focus=0; count=top=0;
    request(args,0);
}
static void back(void) {
    if (playing) { stop_video(0); return; }
    if (keyboard) { keyboard=0; return; }
    if (loading) return;
    if (screen==EPISODES) {
        screen=DETAILS; top=count=focus=0;
        char args[110]; snprintf(args,sizeof(args),"action=details&type=tv&id=%s",detail.id); request(args,0); return;
    }
    if (screen==DETAILS) {
        screen=BROWSE; count=catalog_count; memcpy(rows,catalog,(size_t)count*sizeof(*rows));
        top=result_top; home_index=cache_home_index; focus=top+(page==SAVED ? 2 : 1); ++epoch; redraw_art(); status[0]=0;
        if (page==SAVED && signed_in) load_account();
        return;
    }
    if (page!=0) { nav=0; select_page(0); return; }
    if (library) { select_page(0); return; }
    if (!frame_file) done=1;
}
static void save_title(Item item) {
    if (!strcmp(item.kind,"saved")) copy(item.kind,sizeof(item.kind),item.extra);
    if (strcmp(item.kind,"movie") && strcmp(item.kind,"tv")) return;
    if (signed_in) {
        const int remove=page==SAVED && saved_mode;
        char args[180]; snprintf(args,sizeof(args),"action=save&type=%s&id=%s&remove=%d&offset=%d",
            item.kind,item.id,remove,saved_offset);
        account_request(args,ACCOUNT); return;
    }
    for (int i=0;i<saves;i++) {
        if (strcmp(saved[i].id,item.id) || strcmp(saved[i].kind,item.kind)) continue;
        memmove(saved+i,saved+i+1,(size_t)(--saves-i)*sizeof(*saved));
        store();
        if (page==SAVED && screen==BROWSE) account_snapshot();
        copy(status,sizeof(status),"Removed from Saved."); return;
    }
    if (saves>=48) { copy(status,sizeof(status),"Saved list is full."); return; }
    saved[saves++]=item; store();
    copy(status,sizeof(status),"Added to Saved.");
}
static void tile(int index) {
    if (index<0 || index>=count || loading) return;
    Item item=rows[index];
    if (!strcmp(item.kind,"standing")) return;
    if (!strcmp(item.kind,"saved")) copy(item.kind,sizeof(item.kind),item.extra);
    if (!strcmp(item.kind,"sport") || !strcmp(item.kind,"episode") || !strcmp(item.kind,"highlight") ||
        !strcmp(item.kind,"local") || !strcmp(item.kind,"resume") || !strcmp(item.meta,"Open film")) watch(item);
    else if (!strcmp(item.kind,"season")) open_season(item);
    else details(item);
}
static void key(int index) {
    size_t length=strlen(query);
    if (index==36) { if (length<sizeof(query)-1) strcat(query," "); }
    else if (index==37) { if (length) query[length-1]=0; }
    else if (index==38) search();
    else if (index>=0 && index<36 && length<sizeof(query)-1) { query[length]=keys[index]; query[length+1]=0; }
}
static void choose(int action) {
    dirty=1;
    if (loading) return;
    if (action>=NAV && action<NAV+TAB_COUNT) { nav=action-NAV; select_page(nav); }
    else if (action>=TILE && action<TILE+ROWS) tile(action-TILE);
    else if (action>=KEY && action<KEY+39) key(action-KEY);
    else if (action==FEATURE) { if (count) tile(home_index); }
    else if (action==LIBRARY) show_library();
    else if (action==FILTER) { league=wrap(league+1,6); select_page(SPORTS); focus=0; }
    else if (action==PLAY && !loading) watch(detail);
    else if (action==SPORT_MODE) { sport_page=wrap(sport_page+1,3); select_page(SPORTS); focus=0; }
    else if (action==SIGN_IN) sign_action();
    else if (action==COLLECTION || action==CONTINUE) {
        saved_mode=action==COLLECTION; top=focus=0; account_snapshot();
    }
}
static void handle(int command) {
    dirty=1;
    if (command==EXIT) { done=1; return; }
    if (playing) {
        control_until=SDL_GetTicks64()+3000;
        if (command==BACK) stop_video(0);
        else if (command==OK) player_pause(&player);
        else if (!player.live && (command==LEFT || command==RIGHT)) {
            int seek=max(0,player_position(&player)+(command==LEFT ? -10 : 10));
            if (!player_start(&player,renderer,player.url,0,seek)) { playing=0; copy(status,sizeof(status),"Could not seek in this video."); }
        }
        return;
    }
    if (command==BACK) { back(); return; }
    if (command==SEARCH && !loading) { nav=FIND; select_page(FIND); return; }
    if (loading) return;
    if (command==NEXT && page==SAVED && screen==BROWSE && signed_in && focus<0) {
        account_retry=0; load_account(); return;
    }
    if (keyboard) {
        if (command==LEFT) keypos=wrap(keypos-1,39);
        if (command==RIGHT) keypos=wrap(keypos+1,39);
        if (command==UP) keypos=keypos>=36 ? 27+(keypos-36)*3 : keypos>=9 ? keypos-9 : 36+keypos/3;
        if (command==DOWN) keypos=keypos>=36 ? (keypos-36)*3 : keypos>=27 ? 36+(keypos-27)/3 : keypos+9;
        if (command==OK) key(keypos);
        if (command==SAVE) key(37);
        return;
    }
    if (command==NEXT && page==0 && screen==BROWSE && !library) { show_library(); return; }
    if (focus<0 && screen==BROWSE) {
        if (command==LEFT || command==RIGHT) nav=wrap(nav+(command==LEFT?-1:1),TAB_COUNT);
        if (command==OK) select_page(nav);
        if (command==DOWN) focus=0;
        return;
    }
    if (page==SAVED && screen==BROWSE) {
        if (command==UP) focus=focus>2 ? focus-1 : focus>=1 ? 0 : -1;
        if (command==DOWN) focus=focus<2 && count ? 2 : min(focus+1,count+1);
        if (command==LEFT || command==RIGHT) {
            if (focus==0 && signed_in && ((command==RIGHT && !saved_mode) || (command==LEFT && saved_mode))) {
                choose(saved_mode ? CONTINUE : COLLECTION);
            } else if (focus<2) focus=command==RIGHT ? 1 : 0;
        }
        if (command==OK) {
            if (focus==1 || (!signed_in && focus<2)) sign_action();
            else if (focus>=2) tile(focus-2);
            else choose(saved_mode ? CONTINUE : COLLECTION);
        }
        if (command==SAVE && focus>=2) save_title(rows[focus-2]);
        if (signed_in && saved_mode && (command==NEXT || command==PREVIOUS)) {
            if ((command==NEXT && cloud_count==12) || (command==PREVIOUS && saved_offset>=12)) {
                saved_offset+=command==NEXT ? 12 : -12; top=0; focus=0; load_account();
            } else if (command==NEXT) { account_retry=0; load_account(); }
        }
        if (signed_in && !saved_mode && command==NEXT) { account_retry=0; load_account(); }
        if (focus>=2) top=max(0,min(focus-2,max(top,focus-8)));
        return;
    }
    if (command==SAVE) {
        if (page==SPORTS) choose(SPORT_MODE);
        else if (screen==DETAILS) save_title(detail);
        else if (screen==BROWSE && count) save_title(rows[focus ? min(focus-1,count-1) : home_index]);
        return;
    }
    if (screen!=BROWSE) {
        if (command==DOWN) focus=min(focus+1,max(0,count-1));
        if (command==UP) focus=max(0,focus-1);
        if (command==OK) {
            if (screen==DETAILS && !strcmp(detail.kind,"movie")) choose(PLAY);
            else tile(focus);
        }
        if (focus>=top+5) top=focus-4;
        if (focus<top) top=focus;
        return;
    }
    if (command==UP) focus=page==SPORTS && focus>0 ? focus-1 : focus>0 ? 0 : -1;
    if (command==DOWN) focus=page==SPORTS ? min(focus+1,count) : focus==0 && count ? top+1 : focus;
    if (command==LEFT || command==RIGHT || command==NEXT || command==PREVIOUS) {
        int direction=command==LEFT || command==PREVIOUS ? -1 : 1;
        if (page==SPORTS && (focus==0 || command==NEXT || command==PREVIOUS)) {
            league=wrap(league+direction,6); select_page(SPORTS); focus=0;
        } else if (count && focus==0) { home_index=wrap(home_index+direction,count); ++epoch; redraw_art(); }
        else if (count) focus=max(1,min(count,focus+direction));
    }
    if (command==OK) {
        if (page==SPORTS && focus==0) choose(FILTER);
        else if (focus>0) tile(focus-1);
        else if (count) choose(FEATURE);
        else if (page==FIND) keyboard=1;
        else if (page==0) choose(LIBRARY);
        else select_page(page);
    }
    int visible=page==SPORTS ? 6 : 4;
    if (focus>0 && (focus-1<top || focus-1>=top+visible)) {
        top=focus-1<top ? focus-1 : focus-visible; ++epoch; redraw_art();
    }
}
static void account_sync_error(const char *message,int source) {
    copy(status,sizeof(status),message);
    if (source==ACCOUNT_LIBRARY && !account_retry) {
        account_retry=1;
        account_retry_at=SDL_GetTicks64()+2500;
    }
}
static void receive_account(char *body,int source) {
    char *save=NULL, *header=strtok_r(body,"\r\n",&save);
    if (source==ACCOUNT_LOGOUT) {
        reset_account(); account_snapshot(); copy(status,sizeof(status),"Signed out on this device."); return;
    }
    if (!header) { account_sync_error("Account connection failed. Press R1 to retry.",source); return; }
    char *first=strchr(header,'\t'), *second=NULL;
    if (first) { *first++=0; second=strchr(first,'\t'); }
    if (second) *second++=0;
    if (!strcmp(header,"pair") && first && second) {
        copy(pair_code,sizeof(pair_code),first); copy(pair_key,sizeof(pair_key),second);
        poll_after=SDL_GetTicks64()+4500; focus=1;
        return;
    }
    if (!strcmp(header,"pending")) {
        status[0]=0; return;
    }
    if (!strcmp(header,"expired")) {
        reset_account(); account_snapshot(); copy(status,sizeof(status),"Sign-in expired. Please sign in again."); return;
    }
    if (!strcmp(header,"error")) {
        account_sync_error(first ? first : "Could not sync. Press R1 to retry.",source); return;
    }
    if (first && second && (!strcmp(header,"account") || !strcmp(header,"linked"))) {
        copy(refresh_token,sizeof(refresh_token),second); copy(account_name,sizeof(account_name),first);
        pair_code[0]=pair_key[0]=0; signed_in=1; save_session();
        if (!strcmp(header,"linked")) { saved_mode=saved_offset=focus=0; load_account(); return; }
    }
    char *entry=strtok_r(NULL,"\r\n",&save);
    if (entry && !strncmp(entry,"error\t",6)) { account_sync_error(entry+6,source); return; }
    if (source==ACCOUNT_PROGRESS) {
        if (page==SAVED && screen==BROWSE) { saved_offset=0; load_account(); }
        return;
    }
    cloud_count=0;
    if (!saved_offset) cloud_resumes=0;
    for (;entry;entry=strtok_r(NULL,"\r\n",&save)) {
        Item item; parse_item(&item,entry);
        if (!strcmp(item.kind,"saved") && cloud_count<12) cloud_saved[cloud_count++]=item;
        if (!strcmp(item.kind,"resume") && cloud_resumes<10) cloud_resume[cloud_resumes++]=item;
    }
    account_loaded=1; account_retry=0; account_retry_at=0;
    account_snapshot();
}
static void receive(SDL_Event *event) {
    if (event->user.code==2) {
        Picture *image=event->user.data1;
        SDL_WaitThread(artwork,NULL); artwork=NULL;
        if (image->epoch==epoch && image->pixels) {
            int slot=image->slot; SDL_DestroyTexture(images[slot]);
            images[slot]=SDL_CreateTexture(renderer,SDL_PIXELFORMAT_RGBA32,SDL_TEXTUREACCESS_STATIC,image->w,image->h);
            if (images[slot]) SDL_UpdateTexture(images[slot],NULL,image->pixels,image->w*4);
            widths[slot]=image->w; heights[slot]=image->h; dirty=1;
        }
        stbi_image_free(image->pixels); free(image); next_picture(); return;
    }
    Response *reply=event->user.data1; SDL_WaitThread(network,NULL); network=NULL; loading=0; dirty=1;
    if (reply->epoch!=epoch) { free(reply); return; }
    status[0]=0;
    if (event->user.code>=ACCOUNT) {
        receive_account(reply->body,event->user.code);
        memset(reply->body,0,sizeof(reply->body)); free(reply); return;
    }
    if (!reply->body[0]) { copy(status,sizeof(status),"Connection failed. Check Wi-Fi and try again."); free(reply); return; }
    if (event->user.code==1) {
        int i=resume_index(), live=0;
        char *save=NULL;
        char *line=strtok_r(reply->body,"\r\n",&save);
        if (line && !strcmp(line,"status\tcatalog-not-configured")) {
            copy(status,sizeof(status),"Video catalog isn't configured on the server.");
            free(reply); return;
        }
        if (line && !strcmp(line,"status\tno-title-feed")) {
            copy(status,sizeof(status),"No playable feed is listed for this title.");
            free(reply); return;
        }
        video_count=video_next=0;
        for (;line && video_count<4;line=strtok_r(NULL,"\r\n",&save)) {
            char *tab=strchr(line,'\t');
            if (!tab) continue;
            *tab++=0;
            if (strlen(line)>=sizeof(video_sources[0]) ||
                (strncmp(line,"https://",8) && !(frame_file && !strncmp(line,"http://127.0.0.1:",17)))) continue;
            int is_live=!strcmp(tab,"live");
            if (video_count && live!=is_live) continue;
            live=is_live;
            copy(video_sources[video_count++],sizeof(video_sources[0]),line);
        }
        if (!video_count) copy(status,sizeof(status),"No direct video feed is available on muOS for this title.");
        else if (!start_next_feed(live,signed_in ? resume_override : i>=0 ? history[i].position : resume_override))
            copy(status,sizeof(status),"FFmpeg could not start. Check the playback runtime.");
        free(reply); return;
    }
    count=0; top=home_index=0;
    char *save=NULL;
    for (char *line=strtok_r(reply->body,"\r\n",&save);line && count<ROWS;line=strtok_r(NULL,"\r\n",&save)) {
        if (!strncmp(line,"description\t",12)) { copy(overview,sizeof(overview),line+12); continue; }
        Item item; parse_item(&item,line);
        if (screen==DETAILS && (!strcmp(item.kind,"movie") || !strcmp(item.kind,"tv"))) detail=item;
        else rows[count++]=item;
    }
    if (library) add_local_files();
    if (screen==DETAILS && !overview[0]) copy(overview,sizeof(overview),detail.meta);
    if (screen==BROWSE && !count) copy(status,sizeof(status),page==SPORTS ? "No entries for this league." : "No matches found.");
    redraw_art(); free(reply);
}
static void draw_saved(void) {
    text(3,"Saved",24,66,290,255);
    if (!signed_in && pair_code[0]) {
        pill(rect(24,122,592,268),22,24,33,50,255);
        text(2,"Link your OpenCloud account",47,142,545,250);
        text(1,"On your phone or laptop, open",47,189,545,194);
        text(1,"opencloud-web.onrender.com/handheld/sign-in",47,219,545,244);
        text(3,pair_code,47,251,360,255);
        text(0,"Enter this code there. This screen updates when linked.",47,313,540,196);
        SDL_Rect check=rect(45,342,152,34);
        if (focus>=0) outline(check); else pill(check,11,44,58,81,255);
        text(0,"Check sign-in",59,349,128,255); button(check,SIGN_IN);
        return;
    }
    SDL_Rect account=rect(486,78,130,36);
    if (focus==1 || (!signed_in && focus==0)) outline(account); else pill(account,12,36,46,64,255);
    text(1,signed_in ? "Sign out" : "Sign in",account.x+22,account.y+7,104,246); button(account,SIGN_IN);
    if (!signed_in) {
        text(1,"Sign in for your collection and Continue Watching.",24,124,585,195);
        if (!count) text(1,"Titles saved on this device will appear here.",24,188,575,217);
    } else {
        if (account_name[0]) text(0,account_name,163,85,293,198);
        for (int i=0;i<2;i++) {
            SDL_Rect tab=rect(24+i*185,121,i ? 152 : 173,35);
            if (focus==0 && saved_mode==i) outline(tab);
            else pill(tab,12,saved_mode==i ? 44 : 26,saved_mode==i ? 60 : 36,saved_mode==i ? 86 : 54,255);
            text(1,i ? "My Collection" : "Continue Watching",tab.x+12,tab.y+6,tab.w-20,235);
            button(tab,i ? COLLECTION : CONTINUE);
        }
        if (!count) text(1,loading || account_retry_at ? "Syncing your account..." :
            !account_loaded ? "Collection and progress are unavailable." :
            saved_mode ? "Your collection is empty." : "You're all caught up.",24,193,585,217);
    }
    for (int i=0;i<6 && top+i<count;i++) {
        const int index=top+i; Item *item=&rows[index];
        SDL_Rect tile_box=rect(24,173+i*43,592,37);
        if (focus==index+2) outline(tile_box); else pill(tile_box,11,23,32,48,255);
        text(1,item->title,37,tile_box.y+7,429,247);
        text(0,item->meta,476,tile_box.y+9,127,195);
        button(tile_box,TILE+index);
    }
}
static void draw(void) {
    hit_count=0;
    fill(rect(0,0,WIDTH,HEIGHT),12,15,23,255);
    if (playing) {
        if (player.frames) SDL_RenderCopy(renderer,player.texture,NULL,&(SDL_Rect){0,60,640,360});
        if (!player.frames) text(2,"Starting video...",26,209,580,232);
        else if (player.buffering && !player.paused) text(2,"Buffering...",26,428,580,232);
        else if (SDL_GetTicks64()<control_until || player.paused) {
            fill(rect(0,372,640,108),9,13,21,238);
            text(2,chosen.title,25,384,590,255);
            char clock[100]; int secs=player_position(&player);
            snprintf(clock,sizeof(clock),"%s   %s",player.live ? "LIVE" : "",player.paused ? "Paused" : "Playing");
            if (!player.live) snprintf(clock,sizeof(clock),"%02d:%02d   %s",secs/60,secs%60,player.paused ? "Paused" : "Playing");
            text(0,clock,25,420,580,201);
            text(0,player.live ? "A  Pause / Play    B  Back" : "A  Pause / Play    B  Back    Left / Right  Seek",
                25,450,590,188);
        }
        return;
    }
    if (!keyboard && page!=SPORTS && (screen!=BROWSE || (count && page!=FIND && page!=SAVED))) {
        cover(0,rect(0,0,640,350));
        for (int y=0;y<350;y+=2) fill(rect(0,y,640,2),12,15,23,(Uint8)min(255,36+y*y/540));
        for (int x=0;x<405;x+=3) fill(rect(x,52,3,298),12,15,23,(Uint8)(110*(405-x)/405));
    }
    fill(rect(0,0,640,55),10,13,21,206);
    text(4,"OpenCloud",23,12,164,255);
    if (screen==BROWSE && !keyboard) {
        const int positions[]={234,329,423,518};
        for (int i=0;i<TAB_COUNT;i++) {
            SDL_Rect box=rect(positions[i]-10,10,82,34);
            if (focus<0 && i==nav) outline(box);
            else if (i==page) pill(box,12,37,48,68,236);
            text(1,tabs[i],positions[i],16,72,i==page ? 255 : 205); button(box,NAV+i);
        }
    }
    if (keyboard) {
        text(3,"Search OpenCloud",24,71,590,255);
        SDL_Rect field=rect(24,132,592,48); pill(field,15,35,43,57,255);
        text(2,query[0] ? query : "Movie or series title",36,143,558,query[0] ? 255 : 175);
        for (int i=0;i<39;i++) {
            int col=i<36 ? i%9 : (i-36)*3, row=i<36 ? i/9 : 4;
            SDL_Rect box=rect(24+col*66,199+row*44,i<36 ? 59 : 191,38);
            if (keypos==i) outline(box); else pill(box,10,27,35,50,255);
            char label[2]={i<36 ? keys[i] : 0,0};
            const char *name=i<36 ? label : i==36 ? "Space" : i==37 ? "Delete" : "Search";
            text(1,name,box.x+(i<36 ? 23 : 62),box.y+8,box.w-10,250);
            button(box,KEY+i);
        }
        text(0,"A  Select    B  Back    X  Delete",24,449,580,189);
        return;
    }
    int y_footer=449;
    if (screen!=BROWSE) {
        text(3,detail.title,24,76,595,255);
        char meta[110]; snprintf(meta,sizeof(meta),"%s  %s%s",detail.meta,detail.extra[0] ? "Rating " : "",detail.extra);
        text(1,meta,25,123,580,218);
        if (screen==DETAILS && overview[0]) paragraph(overview,25,149,580);
        if (screen==DETAILS && !strcmp(detail.kind,"movie") && !loading) {
            SDL_Rect play=rect(24,247,134,42); outline(play);
            text(1,"Watch now",43,257,113,255); button(play,PLAY);
        } else {
            text(1,screen==EPISODES ? "Episodes" : "Seasons",24,221,580,238);
            for (int i=0;i<5 && top+i<count;i++) {
                int index=top+i;
                SDL_Rect box=rect(24,248+i*36,592,32);
                if (index==focus) outline(box); else pill(box,10,28,35,47,238);
                text(0,rows[index].title,37,box.y+7,409,244);
                text(0,rows[index].meta,485,box.y+7,124,190); button(box,TILE+index);
            }
        }
    } else if (page==SAVED) {
        draw_saved();
    } else if (page==SPORTS) {
        text(3,"Sports",24,69,580,255);
        SDL_Rect filter=rect(24,121,193,34);
        if (focus==0) outline(filter); else pill(filter,12,33,44,62,255);
        text(1,league_names[league],35,126,145,248); text(1,">",183,126,25,220); button(filter,FILTER);
        SDL_Rect mode=rect(232,121,173,34);
        pill(mode,12,33,44,62,255); text(1,sport_labels[sport_page],243,126,150,248); button(mode,SPORT_MODE);
        for (int i=0;i<6 && top+i<count;i++) {
            int index=top+i; Item *game=&rows[index];
            SDL_Rect box=rect(24,166+i*44,592,40);
            if (index+1==focus) outline(box); else pill(box,10,28,35,47,255);
            text(1,game->title,36,box.y+9,440,246);
            text(0,!strcmp(game->flag,"1") ? "Watch live" : game->meta,488,box.y+10,119,198);
            button(box,TILE+index);
        }
    } else if (count) {
        Item *item=&rows[home_index];
        text(0,page==FIND ? "Search results" : "Featured",24,79,575,211);
        text(3,item->title,24,104,591,255);
        char meta[145]; snprintf(meta,sizeof(meta),"%s   %s",!strcmp(item->kind,"tv") ? "Series" : "Movie",item->meta);
        text(1,meta,25,154,565,200);
        SDL_Rect open=rect(24,190,130,40);
        if (focus==0) outline(open); else pill(open,13,54,69,91,255);
        text(1,"Open title",44,199,100,255); button(open,FEATURE);
        SDL_Rect library_button=rect(170,190,193,40);
        if (page==0 && !library) { text(0,"R  Open films",182,202,170,218); button(library_button,LIBRARY); }
        text(2,library ? "Open films" : page==HOME ? "Trending now" : query,24,248,550,249);
        for (int i=0;i<4 && top+i<count;i++) {
            int index=top+i; SDL_Rect box=rect(24+i*151,283,139,120);
            if (index+1==focus) outline(box);
            cover(i+1,box);
            text(0,rows[index].title,box.x,413,box.w,235); button(box,TILE+index);
        }
    } else if (page==0 && !loading) {
        text(3,"OpenCloud",24,100,580,255);
        SDL_Rect library=rect(24,174,182,40);
        if (focus==0) outline(library); else pill(library,13,54,69,91,255);
        text(1,"Open films",45,182,150,250); button(library,LIBRARY);
    }
    fill(rect(0,440,640,40),12,15,23,255);
    if (status[0]) text(0,status,23,y_footer,596,230);
    else text(0,page==SPORTS ? "A  Select    B  Back    X  View    L / R  League" :
        page==SAVED && signed_in && saved_mode ? "A  Open    B  Back    X  Remove    L / R  More" :
        page==SAVED && signed_in ? "A  Resume    B  Back    R1  Refresh" :
        "A  Select    B  Back    X  Save    Y  Search",23,y_footer,596,183);
}
static void display(void) {
    draw();
    if (frame_file) {
        static Uint64 previous;
        const Uint64 now=SDL_GetTicks64();
        if (!playing || now-previous>200) {
            previous=now;
            char temporary[640]; snprintf(temporary,sizeof(temporary),"%s.tmp",frame_file);
            SDL_Surface *frame=SDL_CreateRGBSurfaceWithFormat(0,640,480,24,SDL_PIXELFORMAT_RGB24);
            if (frame) {
                if (SDL_RenderReadPixels(renderer,NULL,SDL_PIXELFORMAT_RGB24,frame->pixels,frame->pitch)==0 &&
                    SDL_SaveBMP(frame,temporary)==0) rename(temporary,frame_file);
                SDL_FreeSurface(frame);
            }
        }
    }
    SDL_RenderPresent(renderer); dirty=0;
}
static int keyboard_command(SDL_Keycode keycode) {
    switch (keycode) {
        case SDLK_UP:return UP; case SDLK_DOWN:return DOWN; case SDLK_LEFT:return LEFT; case SDLK_RIGHT:return RIGHT;
        case SDLK_RETURN:case SDLK_SPACE:return OK; case SDLK_ESCAPE:case SDLK_BACKSPACE:return BACK;
        case SDLK_x:return SAVE; case SDLK_y:case SDLK_SLASH:return SEARCH;
        case SDLK_PAGEUP:return PREVIOUS; case SDLK_PAGEDOWN:return NEXT;
        default:return -1;
    }
}
static int controller_command(int button, SDL_JoystickID id) {
    SDL_GameController *pad=SDL_GameControllerFromInstanceID(id);
    const char *name=pad ? SDL_GameControllerName(pad) : NULL;
    int muos=name && strstr(name,"muOS-Keys");
    switch (button) {
        case SDL_CONTROLLER_BUTTON_B: return muos ? BACK : OK;
        case SDL_CONTROLLER_BUTTON_A: return muos ? OK : BACK;
        case SDL_CONTROLLER_BUTTON_Y: return SAVE;
        case SDL_CONTROLLER_BUTTON_X:case SDL_CONTROLLER_BUTTON_START: return SEARCH;
        case SDL_CONTROLLER_BUTTON_DPAD_UP:return UP; case SDL_CONTROLLER_BUTTON_DPAD_DOWN:return DOWN;
        case SDL_CONTROLLER_BUTTON_DPAD_LEFT:return LEFT; case SDL_CONTROLLER_BUTTON_DPAD_RIGHT:return RIGHT;
        case SDL_CONTROLLER_BUTTON_LEFTSHOULDER:return PREVIOUS; case SDL_CONTROLLER_BUTTON_RIGHTSHOULDER:return NEXT;
        default:return -1;
    }
}
static void input(SDL_Event *e) {
    int command=-1;
    if (e->type==SDL_QUIT) done=1;
    else if (e->type==events) { receive(e); return; }
    else if (e->type==SDL_KEYDOWN) command=keyboard_command(e->key.keysym.sym);
    else if (e->type==SDL_CONTROLLERBUTTONDOWN) command=controller_command(e->cbutton.button,e->cbutton.which);
    else if (e->type==SDL_JOYBUTTONDOWN && !SDL_GameControllerFromInstanceID(e->jbutton.which)) {
        static const int fallback[]={-1,-1,OK,BACK,SEARCH,SAVE,PREVIOUS,NEXT};
        if (e->jbutton.button<sizeof(fallback)/sizeof(*fallback)) command=fallback[e->jbutton.button];
    } else if (e->type==SDL_MOUSEBUTTONDOWN) {
        SDL_Point point={e->button.x,e->button.y};
        for (int i=hit_count-1;i>=0;i--) if (SDL_PointInRect(&point,&hit[i])) { choose(actions[i]); break; }
    } else if (e->type==SDL_JOYHATMOTION && !SDL_GameControllerFromInstanceID(e->jhat.which)) {
        if (e->jhat.value&SDL_HAT_UP) command=UP; else if (e->jhat.value&SDL_HAT_DOWN) command=DOWN;
        else if (e->jhat.value&SDL_HAT_LEFT) command=LEFT; else if (e->jhat.value&SDL_HAT_RIGHT) command=RIGHT;
    } else if (e->type==SDL_CONTROLLERAXISMOTION || (e->type==SDL_JOYAXISMOTION &&
        !SDL_GameControllerFromInstanceID(e->jaxis.which))) {
        int axis=e->type==SDL_CONTROLLERAXISMOTION ? e->caxis.axis : e->jaxis.axis;
        int value=e->type==SDL_CONTROLLERAXISMOTION ? e->caxis.value : e->jaxis.value;
        if (axis<4 && abs(value)>18000) {
            command=axis%2 ? value<0 ? UP : DOWN : value<0 ? LEFT : RIGHT;
            if (held==command) return;
            held=command; last_press=SDL_GetTicks64()+280;
        } else if (axis<4 && abs(value)<9000 && held>=0 && (axis%2 ? held<=DOWN : held>=LEFT)) held=-1;
    }
    if (command>=0) handle(command);
}
int main(void) {
    signal(SIGPIPE,SIG_IGN);
    frame_file=getenv("OPENCLOUD_FRAME"); state_file=getenv("OPENCLOUD_STATE");
    if (!state_file) state_file="opencloud-state.bin";
    snprintf(account_file,sizeof(account_file),"%s.account",state_file);
    api=getenv("OPENCLOUD_API"); if (!api) api="https://opencloud-web.onrender.com";
    Uint32 subsystems=frame_file ? SDL_INIT_EVENTS|SDL_INIT_TIMER : SDL_INIT_VIDEO|SDL_INIT_GAMECONTROLLER;
    if (SDL_Init(subsystems)<0) { fprintf(stderr,"%s\n",SDL_GetError()); return 1; }
    SDL_InitSubSystem(SDL_INIT_AUDIO);
    const char *mapping=getenv("SDL_GAMECONTROLLERCONFIG_FILE");
    if (mapping && !frame_file) SDL_GameControllerAddMappingsFromFile(mapping);
    SDL_Surface *preview=NULL;
    SDL_Window *window=NULL;
    if (frame_file) {
        preview=SDL_CreateRGBSurfaceWithFormat(0,WIDTH,HEIGHT,32,SDL_PIXELFORMAT_RGBA32);
        if (preview) renderer=SDL_CreateSoftwareRenderer(preview);
    } else {
        window=SDL_CreateWindow("OpenCloud",SDL_WINDOWPOS_CENTERED,SDL_WINDOWPOS_CENTERED,WIDTH,HEIGHT,
            SDL_WINDOW_FULLSCREEN_DESKTOP);
        if (window) renderer=SDL_CreateRenderer(window,-1,SDL_RENDERER_ACCELERATED);
        if (!renderer && window) renderer=SDL_CreateRenderer(window,-1,SDL_RENDERER_SOFTWARE);
    }
    if (!renderer || !load_fonts()) { fprintf(stderr,"Could not initialise display or Inter.ttf: %s\n",SDL_GetError()); return 1; }
    SDL_RenderSetLogicalSize(renderer,640,480); SDL_SetRenderDrawBlendMode(renderer,SDL_BLENDMODE_BLEND);
    if (window) SDL_ShowCursor(SDL_DISABLE);
    events=SDL_RegisterEvents(1);
    for (int i=0;i<SDL_NumJoysticks();i++) {
        if (SDL_IsGameController(i)) SDL_GameControllerOpen(i);
        else SDL_JoystickOpen(i);
    }
    const char *fifo=getenv("OPENCLOUD_CONTROLS"); int fd=fifo ? open(fifo,O_RDWR|O_NONBLOCK) : -1;
    if (fd>=0) controls=fdopen(fd,"r");
    restore(); restore_session(); select_page(HOME);
    const char *test=getenv("OPENCLOUD_TEST_VIDEO");
    if (frame_file && test && player_start(&player,renderer,test,0,0)) {
        playing=attempted_preview=1; copy(chosen.title,sizeof(chosen.title),"Playback test");
    }
    while (!done) {
        SDL_Event event;
        if (SDL_WaitEventTimeout(&event,playing || controls || held>=0 ? 8 : 50)) {
            input(&event); while (SDL_PollEvent(&event)) input(&event);
        }
        if (controls) {
            char command[80];
            clearerr(controls);
            while (fgets(command,sizeof(command),controls)) {
                int x,y;
                if (sscanf(command,"click %d %d",&x,&y)==2) {
                    SDL_Event click={.button={.type=SDL_MOUSEBUTTONDOWN,.x=x,.y=y}}; input(&click);
                } else {
                    int value=atoi(command); if (value>=UP && value<=EXIT) handle(value);
                }
            }
        }
        if (held>=0 && SDL_GetTicks64()>last_press) { handle(held); last_press=SDL_GetTicks64()+100; }
        if (!loading && !playing && page==SAVED && pair_code[0] && SDL_GetTicks64()>poll_after) check_pair();
        if (!loading && !playing && page==SAVED && signed_in && account_retry_at &&
            SDL_GetTicks64()>=account_retry_at) load_account();
        if (playing) {
            int result=player_tick(&player);
            if (result>0) dirty=1;
            if (result<0) {
                int decoded=player.frames;
                int eof=result==-2;
                fprintf(stderr,"Decoded %d frames\n",decoded);
                if (!eof && video_next<video_count && start_next_feed(player.live,player_position(&player))) dirty=1;
                else {
                    stop_video(eof && decoded);
                    copy(status,sizeof(status),decoded && eof ? "Playback ended." : "Stream disconnected. Press A to retry.");
                    if (attempted_preview) done=1;
                }
            }
        }
        if (dirty) display();
    }
    stop_video(0);
    if (network) SDL_WaitThread(network,NULL);
    if (artwork) SDL_WaitThread(artwork,NULL);
    if (controls) fclose(controls);
    SDL_DestroyRenderer(renderer);
    if (preview) SDL_FreeSurface(preview);
    if (window) SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}

package com.opencloud.firetv;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;

public final class MainActivity extends Activity {
    private static final String HOST = "opencloud-web.onrender.com";
    private static final String HOME = "https://" + HOST + "/?firetv=1";
    private static final int PLAYER_BACKGROUND = 0xff08090b;
    private static final int PLAYER_TEXT = 0xfff4f4f4;
    private WebView browser;
    private FrameLayout root;
    private View fullscreen;
    private LinearLayout playbackBar;
    private LinearLayout timelineBar;
    private SeekBar timeline;
    private TextView playbackTime;
    private Button togglePlaybackButton;
    private Button playbackBackButton;
    private double playbackDuration;
    private long seekPendingUntil;
    private Button expandPlaybackButton;
    private boolean expandedPlayback;
    private boolean playbackChromeIdle;
    private boolean nativePlaying;
    private double lastTimelineSeconds = -1;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private final FullscreenClient fullscreenClient = new FullscreenClient();
    private MediaSession mediaSession;
    private boolean backPending;
    private final Runnable updateTimeline = this::refreshTimeline;
    private final Runnable hidePlaybackChrome = () -> {
        if (!nativePlaying || expandedPlayback || !hasWindowFocus() || playbackBar == null) return;
        playbackChromeIdle = true;
        applyPlaybackChrome();
        fullscreen.requestFocus();
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        browser = new WebView(this);
        browser.setBackgroundColor(0xff10151d);
        root.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        fillScreen();

        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setMediaPlaybackRequiresUserGesture(false);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        browser.getSettings().setSupportMultipleWindows(false);
        browser.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        browser.getSettings().setUserAgentString(browser.getSettings().getUserAgentString() + " OpenCloudFireTV/1.0");
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, true);
        browser.setWebViewClient(new AppNavigation());
        browser.setWebChromeClient(fullscreenClient);
        preparePlatinumFullscreen();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(browser, "OpenCloudTvPlayback",
                Collections.singleton("https://" + HOST), (view, message, origin, mainFrame, reply) -> {
                    if (mainFrame && firstParty(origin) && "ready".equals(message.getData())) {
                        activatePreparedVideo();
                    }
                });
        }

        mediaSession = new MediaSession(this, "OpenCloud");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { sendRemote("MediaPlay", 0); }
            @Override public void onPause() { sendRemote("MediaPause", 0); }
            @Override public void onFastForward() { sendRemote("MediaFastForward", 228); }
            @Override public void onRewind() { sendRemote("MediaRewind", 227); }
        });
        mediaSession.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY |
                PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND)
            .setState(PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0f).build());

        browser.loadUrl(HOME);
        browser.requestFocus();
    }

    private void preparePlatinumFullscreen() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        try (InputStream source = getAssets().open("platinum-fullscreen.js");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = source.read(buffer)) != -1) bytes.write(buffer, 0, count);
            WebViewCompat.addDocumentStartJavaScript(browser,
                new String(bytes.toByteArray(), StandardCharsets.UTF_8),
                Collections.singleton("https://cinesrc.st"));
        } catch (IOException | UnsupportedOperationException error) {
            android.util.Log.w("OpenCloud", "Could not set up fullscreen playback", error);
        }
    }

    private static boolean firstParty(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null;
    }

    private void activatePreparedVideo() {
        browser.evaluateJavascript("Boolean(document.querySelector('#playerOverlay:not(.hidden):not(.closing)[data-active-provider=platinum] #playerFrame')===document.activeElement)", ready -> {
            if (!"true".equals(ready) || fullscreen != null || !hasWindowFocus()) return;
            long now = SystemClock.uptimeMillis();
            browser.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_CENTER, 0));
            browser.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER, 0));
        });
    }

    private static boolean externalDestination(Uri uri) {
        if (!"https".equals(uri.getScheme()) || uri.getUserInfo() != null ||
            (uri.getPort() != -1 && uri.getPort() != 443)) return false;
        String host = uri.getHost();
        String path = uri.getPath();
        if (uri.getQuery() == null && uri.getFragment() == null) {
            switch (uri.toString()) {
                case "https://www.nba.com/league-pass-purchase":
                case "https://www.wnba.com/leaguepass":
                case "https://www.nfl.com/ways-to-watch/":
                case "https://www.nfl.com/international/ways-to-watch/australia":
                case "https://www.nhl.com/info/how-to-watch-and-stream-nhl-games":
                case "https://www.mlb.com/live-stream-games":
                    return true;
            }
        }
        return "github.com".equals(host) || "www.hbomax.com".equals(host) ||
            "help.hbomax.com".equals(host) || ("www.espn.com".equals(host) && path != null &&
            path.matches("/watch/player/_/(eventCalendarId/[0-9]{1,20}|id/[a-fA-F0-9-]{36})/?"));
    }

    private final class AppNavigation extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame() || firstParty(request.getUrl())) return false;
            Uri uri = request.getUrl();
            if (request.hasGesture() && externalDestination(uri)) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                catch (ActivityNotFoundException ignored) { }
            }
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!"GET".equals(request.getMethod()) || !firstParty(request.getUrl())) return null;
            String name = request.getUrl().getPath();
            if (name == null) return null;
            if ("/".equals(name)) name = "/index.html";
            if (!name.equals("/index.html") && !name.equals("/offline.html") &&
                !name.matches("/assets/[a-zA-Z0-9._/-]+") && !name.equals("/offline-worker.js")) return null;
            if (name.contains("..")) return null;
            try {
                String mime = mimeType(name);
                String encoding = mime.startsWith("text/") || mime.equals("application/javascript") ? "UTF-8" : null;
                return new WebResourceResponse(mime, encoding, getAssets().open("www" + name));
            } catch (IOException missing) { return null; }
        }
    }

    private static String mimeType(String name) {
        switch (name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": return "application/javascript";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpeg": case "jpg": return "image/jpeg";
            case "webp": return "image/webp";
            case "mp4": return "video/mp4";
            case "webm": return "video/webm";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    private final class FullscreenClient extends WebChromeClient {
        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreen != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreen = view;
            fullscreenCallback = callback;
            browser.setVisibility(View.INVISIBLE);
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            view.requestFocus();
            browser.evaluateJavascript("(function(){const player=document.querySelector('#playerOverlay:not(.hidden)[data-active-provider=platinum]');" +
                "if(!player)return null;" +
                "return ['#playerSeriesTitle','.player-episode-title:not(.hidden)'].map(id=>player.querySelector(id)?.textContent?.trim()||'');})()",
                result -> {
                    if (fullscreen != view || result == null || "null".equals(result)) return;
                    try {
                        JSONArray titles = new JSONArray(result);
                        showPlaybackBar(titles.optString(0), titles.optString(1));
                    } catch (JSONException invalid) {
                        showPlaybackBar("", "");
                    }
                });
            fillScreen();
        }

        @Override public void onHideCustomView() {
            if (fullscreen == null) return;
            root.removeView(fullscreen);
            if (playbackBar != null) root.removeView(playbackBar);
            if (timelineBar != null) root.removeView(timelineBar);
            root.removeCallbacks(updateTimeline);
            root.removeCallbacks(hidePlaybackChrome);
            playbackBar = null;
            timelineBar = null;
            timeline = null;
            playbackTime = null;
            togglePlaybackButton = null;
            playbackBackButton = null;
            playbackDuration = 0;
            seekPendingUntil = 0;
            expandPlaybackButton = null;
            expandedPlayback = false;
            playbackChromeIdle = false;
            nativePlaying = false;
            lastTimelineSeconds = -1;
            fullscreen = null;
            browser.setVisibility(View.VISIBLE);
            browser.requestFocus();
            CustomViewCallback callback = fullscreenCallback;
            fullscreenCallback = null;
            if (callback != null) callback.onCustomViewHidden();
            fillScreen();
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable controlBackground(int color) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(24));
        return shape;
    }

    private GradientDrawable focusBackground() {
        GradientDrawable shape = controlBackground(0xff202123);
        shape.setStroke(dp(2), PLAYER_TEXT);
        return shape;
    }

    private Button playbackAction(LinearLayout row, String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setTextColor(PLAYER_TEXT);
        StateListDrawable background = new StateListDrawable();
        background.addState(new int[] { android.R.attr.state_focused }, focusBackground());
        background.addState(new int[0], controlBackground(0x00000000));
        button.setBackground(background);
        button.setStateListAnimator(null);
        button.setPadding(dp(14), 0, dp(14), 0);
        button.setMinimumWidth(0);
        button.setMinWidth(0);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, dp(34));
        params.setMarginStart(dp(6));
        row.addView(button, params);
        button.setOnClickListener(view -> action.run());
        return button;
    }

    private void showPlaybackBar(String title, String episode) {
        playbackBar = new LinearLayout(this);
        playbackBar.setGravity(Gravity.CENTER_VERTICAL);
        playbackBar.setPadding(dp(14), 0, dp(16), 0);
        playbackBar.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { 0xd908090b, 0x0008090b }));
        playbackBackButton = playbackAction(playbackBar, "‹   Back", this::onBackPressed);

        TextView label = new TextView(this);
        label.setText(episode.isEmpty() ? title : title + " · " + episode);
        label.setTextSize(15);
        label.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        label.setTextColor(PLAYER_TEXT);
        label.setSingleLine();
        label.setEllipsize(TextUtils.TruncateAt.END);
        label.setPadding(dp(14), 0, dp(10), 0);
        playbackBar.addView(label, new LinearLayout.LayoutParams(0, -2, 1));
        root.addView(playbackBar, new FrameLayout.LayoutParams(-1, dp(46), Gravity.TOP));
        showTimeline();
        setExpandedPlayback(false);
        togglePlaybackButton.requestFocus();
        refreshTimeline();
    }

    private void showTimeline() {
        timelineBar = new LinearLayout(this);
        timelineBar.setOrientation(LinearLayout.VERTICAL);
        timelineBar.setPadding(dp(18), dp(3), dp(18), dp(7));
        timelineBar.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
            new int[] { 0xf008090b, 0x0008090b }));
        timeline = new SeekBar(this);
        timeline.setContentDescription("Playback timeline. Left and right to seek.");
        timeline.setMax(1000);
        timeline.setKeyProgressIncrement(5);
        timeline.setFocusable(true);
        timeline.setProgressTintList(ColorStateList.valueOf(PLAYER_TEXT));
        timeline.setProgressBackgroundTintList(ColorStateList.valueOf(0xff48494c));
        timeline.setThumbTintList(ColorStateList.valueOf(PLAYER_TEXT));
        timeline.setSplitTrack(false);
        timeline.setOnFocusChangeListener((view, focused) -> view.setBackground(
            focused ? focusBackground() : null));
        timeline.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
            @Override public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (!fromUser || playbackDuration <= 0) return;
                double seconds = playbackDuration * progress / bar.getMax();
                seekPendingUntil = SystemClock.uptimeMillis() + 1800;
                showTime(seconds);
                browser.evaluateJavascript("(function(){const player=document.querySelector('#playerOverlay:not(.hidden)[data-active-provider=platinum]');" +
                    "if(player)player.dispatchEvent(new CustomEvent('opencloud:fire-seek',{detail:" + seconds + "}));})()", null);
            }
        });
        timelineBar.addView(timeline, new LinearLayout.LayoutParams(-1, dp(26)));
        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER_VERTICAL);
        timelineBar.addView(actions, new LinearLayout.LayoutParams(-1, dp(40)));
        togglePlaybackButton = playbackAction(actions, "Ⅱ", () -> sendRemote("MediaPlayPause", 179));
        togglePlaybackButton.setContentDescription("Pause");
        togglePlaybackButton.setTextSize(18);
        togglePlaybackButton.setTextColor(PLAYER_BACKGROUND);
        StateListDrawable playBackground = new StateListDrawable();
        playBackground.addState(new int[] { android.R.attr.state_focused }, controlBackground(0xffffffff));
        playBackground.addState(new int[0], controlBackground(0xd9e6e9ee));
        togglePlaybackButton.setBackground(playBackground);
        playbackTime = new TextView(this);
        playbackTime.setTextSize(13);
        playbackTime.setTextColor(PLAYER_TEXT);
        playbackTime.setPadding(dp(12), 0, 0, 0);
        actions.addView(playbackTime);
        actions.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        expandPlaybackButton = playbackAction(actions, "⛶", () -> setExpandedPlayback(true));
        expandPlaybackButton.setContentDescription("Enter fullscreen");
        showTime(0);
        root.addView(timelineBar, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
    }

    private String formatTime(double value) {
        long time = (long)Math.max(0, value);
        return time < 3600 ? String.format(Locale.ROOT, "%d:%02d", time / 60, time % 60)
            : String.format(Locale.ROOT, "%d:%02d:%02d", time / 3600, time / 60 % 60, time % 60);
    }

    private void showTime(double time) {
        playbackTime.setText(formatTime(time) + " / " + formatTime(playbackDuration));
    }

    private void refreshTimeline() {
        if (timeline == null || browser == null) return;
        browser.evaluateJavascript("(function(){const p=document.querySelector('#playerOverlay:not(.hidden)[data-active-provider=platinum]');" +
            "return p?[Number(p.dataset.playbackTime)||0,Number(p.dataset.playbackDuration)||0,p.dataset.playbackPaused==='true']:null;})()", result -> {
                if (timeline == null || result == null || "null".equals(result)) return;
                try {
                    JSONArray state = new JSONArray(result);
                    double seconds = state.optDouble(0, 0);
                    playbackDuration = state.optDouble(1, 0);
                    boolean paused = state.optBoolean(2);
                    if (paused && nativePlaying) {
                        nativePlaying = false;
                        revealPlaybackChrome();
                    } else if (!paused && !nativePlaying && playbackDuration > 0 &&
                            lastTimelineSeconds >= 0 && seconds > lastTimelineSeconds) {
                        nativePlaying = true;
                        armPlaybackChrome();
                    }
                    lastTimelineSeconds = seconds;
                    if (!playbackChromeIdle && !expandedPlayback && playbackDuration > 0 &&
                            SystemClock.uptimeMillis() >= seekPendingUntil) {
                        timeline.setKeyProgressIncrement(Math.max(1, (int)Math.round(10000 / playbackDuration)));
                        timeline.setProgress((int)Math.round(1000 * seconds / playbackDuration));
                        showTime(seconds);
                    }
                    String label = paused ? "▶︎" : "Ⅱ";
                    if (!label.contentEquals(togglePlaybackButton.getText())) {
                        togglePlaybackButton.setText(label);
                        togglePlaybackButton.setContentDescription(paused ? "Play" : "Pause");
                    }
                } catch (JSONException ignored) {}
            });
        root.postDelayed(updateTimeline, playbackChromeIdle || expandedPlayback ? 1200 : 650);
    }

    private void setExpandedPlayback(boolean expanded) {
        if (fullscreen == null || playbackBar == null) return;
        expandedPlayback = expanded;
        playbackChromeIdle = false;
        applyPlaybackChrome();
        if (expanded) fullscreen.requestFocus();
        else expandPlaybackButton.requestFocus();
        armPlaybackChrome();
    }

    private void applyPlaybackChrome() {
        boolean hide = expandedPlayback || playbackChromeIdle;
        playbackBar.setVisibility(hide ? View.GONE : View.VISIBLE);
        timelineBar.setVisibility(hide ? View.GONE : View.VISIBLE);
    }

    private void armPlaybackChrome() {
        root.removeCallbacks(hidePlaybackChrome);
        if (nativePlaying && !expandedPlayback && !playbackChromeIdle && hasWindowFocus()) {
            root.postDelayed(hidePlaybackChrome, 3500);
        }
    }

    private void revealPlaybackChrome() {
        if (playbackChromeIdle) {
            playbackChromeIdle = false;
            applyPlaybackChrome();
            togglePlaybackButton.requestFocus();
        }
        armPlaybackChrome();
    }

    private void fillScreen() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            fillScreen();
            if (playbackBar != null) armPlaybackChrome();
        }
    }

    private void sendRemote(String key, int keyCode) {
        sendRemote(key, keyCode, null);
    }

    private void sendRemote(String key, int keyCode, ValueCallback<String> callback) {
        if (browser == null || browser.getUrl() == null || !firstParty(Uri.parse(browser.getUrl()))) {
            if (callback != null) callback.onReceiveValue("false");
            return;
        }
        // evaluateJavascript targets the OpenCloud main document. No native object
        // is exposed to the movie iframe or other external frames.
        String script = "(function(){if(location.origin!=='https://" + HOST + "')return false;" +
            "return !(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown'," +
            "{key:'" + key + "',keyCode:" + keyCode + ",bubbles:true,cancelable:true}));})()";
        browser.evaluateJavascript(script, callback);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        if (fullscreen != null && keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP) onBackPressed();
            return true;
        }
        if (playbackBar != null && event.getAction() == KeyEvent.ACTION_DOWN) {
            boolean wasIdle = playbackChromeIdle;
            revealPlaybackChrome();
            if (wasIdle && keyCode == KeyEvent.KEYCODE_DPAD_CENTER) return true;
        }
        if (timeline != null && (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_DPAD_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                if (expandedPlayback) setExpandedPlayback(false);
                View focused = getCurrentFocus();
                boolean up = keyCode == KeyEvent.KEYCODE_DPAD_UP;
                if (focused == timeline) (up ? playbackBackButton : togglePlaybackButton).requestFocus();
                else if (focused == togglePlaybackButton || focused == expandPlaybackButton) {
                    if (up) timeline.requestFocus();
                } else if (!up) timeline.requestFocus();
            }
            return true;
        }
        if (timeline != null && expandedPlayback && keyCode == KeyEvent.KEYCODE_DPAD_CENTER) {
            if (event.getAction() == KeyEvent.ACTION_UP) sendRemote("MediaPlayPause", 179);
            return true;
        }
        String key;
        int code = 0;
        switch (keyCode) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: key = "MediaPlayPause"; code = 179; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: key = "MediaPlay"; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: key = "MediaPause"; break;
            case KeyEvent.KEYCODE_MEDIA_REWIND: key = "MediaRewind"; code = 227; break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: key = "MediaFastForward"; code = 228; break;
            default: return super.dispatchKeyEvent(event);
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) sendRemote(key, code);
        return true;
    }

    @Override public void onBackPressed() {
        if (fullscreen != null) {
            if (expandedPlayback) {
                setExpandedPlayback(false);
                return;
            }
            fullscreenClient.onHideCustomView();
            browser.post(() -> {
                if (browser != null && browser.getUrl() != null && firstParty(Uri.parse(browser.getUrl()))) {
                    browser.evaluateJavascript("(function(){const back=document.querySelector('#playerOverlay:not(.hidden) #playerBackBtn');if(back)back.click();})()", null);
                }
            });
        } else if (!backPending) {
            backPending = true;
            sendRemote("BrowserBack", 4, handled -> {
                backPending = false;
                if (!"true".equals(handled)) finish();
            });
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (mediaSession != null) mediaSession.setActive(true);
        if (browser != null) browser.onResume();
    }

    @Override protected void onPause() {
        sendRemote("MediaPause", 0);
        if (mediaSession != null) mediaSession.setActive(false);
        if (browser != null) browser.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (mediaSession != null) mediaSession.release();
        if (browser != null) {
            root.removeView(browser);
            browser.destroy();
            browser = null;
        }
        super.onDestroy();
    }
}

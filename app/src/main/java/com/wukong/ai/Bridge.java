package com.wukong.ai;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class Bridge {

    // Pollinations 免费文本接口（OpenAI 兼容），匿名可用，无需 API Key
    private static final String API_URL = "https://text.pollinations.ai/openai";

    private final MainActivity act;
    private final WebView web;
    private final SharedPreferences sp;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Handler main = new Handler(Looper.getMainLooper());

    Bridge(MainActivity activity, WebView view) {
        this.act = activity;
        this.web = view;
        this.sp = activity.getSharedPreferences("wukong", Context.MODE_PRIVATE);
    }

    /* ----------------------------- 本地存储 ----------------------------- */

    @JavascriptInterface
    public String get(String key) {
        try {
            return sp.getString(key, "");
        } catch (Throwable t) {
            return "";
        }
    }

    @JavascriptInterface
    public void set(String key, String value) {
        try {
            sp.edit().putString(key, value).apply();
        } catch (Throwable ignored) {
        }
    }

    /* ----------------------------- 选图 ----------------------------- */

    @JavascriptInterface
    public void pickImage() {
        act.pickImage();
    }

    void emitImageError() {
        emit("onImageError");
    }

    void handleImage(final Uri uri) {
        pool.execute(new Runnable() {
            @Override
            public void run() {
                InputStream in = null;
                try {
                    ContentResolver cr = act.getContentResolver();
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    in = cr.openInputStream(uri);
                    BitmapFactory.decodeStream(in, null, bounds);
                    if (in != null) in.close();

                    int longest = Math.max(bounds.outWidth, bounds.outHeight);
                    int sample = 1;
                    while (longest > 0 && longest / (sample * 2) >= 800) sample *= 2;

                    BitmapFactory.Options opt = new BitmapFactory.Options();
                    opt.inSampleSize = sample;
                    in = cr.openInputStream(uri);
                    Bitmap bmp = BitmapFactory.decodeStream(in, null, opt);
                    if (in != null) in.close();
                    if (bmp == null) {
                        emit("onImageError");
                        return;
                    }

                    int w = bmp.getWidth();
                    int h = bmp.getHeight();
                    int big = Math.max(w, h);
                    if (big > 768) {
                        float ratio = 768f / big;
                        Bitmap scaled = Bitmap.createScaledBitmap(bmp,
                                Math.max(1, (int) (w * ratio)), Math.max(1, (int) (h * ratio)), true);
                        if (scaled != bmp) {
                            bmp.recycle();
                            bmp = scaled;
                        }
                    }

                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.JPEG, 80, bos);
                    bmp.recycle();
                    String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    emit("onImage", quote("data:image/jpeg;base64," + b64));
                } catch (Throwable t) {
                    emit("onImageError");
                }
            }
        });
    }

    /* ----------------------------- 对话（流式） ----------------------------- */

    @JavascriptInterface
    public void chat(final String payload) {
        pool.execute(new Runnable() {
            @Override
            public void run() {
                String id = null;
                HttpURLConnection conn = null;
                try {
                    JSONObject req = new JSONObject(payload);
                    id = req.getString("id");
                    String url = req.optString("url", "");
                    if (url.length() == 0) url = API_URL;
                    String key = req.optString("key", "");
                    JSONObject body = req.getJSONObject("body");
                    body.put("stream", true);
                    byte[] data = body.toString().getBytes("UTF-8");

                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(180000);
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setRequestProperty("Accept", "text/event-stream");
                    if (key.length() > 0) {
                        conn.setRequestProperty("Authorization", "Bearer " + key);
                        conn.setRequestProperty("User-Agent", "Wukong/1.0 (Android)");
                    }

                    OutputStream os = conn.getOutputStream();
                    os.write(data);
                    os.flush();
                    os.close();

                    int code = conn.getResponseCode();
                    if (code != 200) {
                        String err = readAll(conn.getErrorStream());
                        String msg = "请求失败（HTTP " + code + "）";
                        try {
                            JSONObject eo = new JSONObject(err);
                            JSONObject e = eo.optJSONObject("error");
                            if (e != null) msg = e.optString("message", msg);
                        } catch (Throwable ignored) {
                        }
                        emit("onError", quote(id), quote(friendly(msg)));
                        return;
                    }

                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder buf = new StringBuilder();
                    String line;
                    long last = 0;
                    while ((line = br.readLine()) != null) {
                        if (!line.startsWith("data:")) continue;
                        String chunk = line.substring(5).trim();
                        if (chunk.length() == 0) continue;
                        if ("[DONE]".equals(chunk)) break;
                        try {
                            JSONObject o = new JSONObject(chunk);
                            JSONArray choices = o.optJSONArray("choices");
                            if (choices == null || choices.length() == 0) continue;
                            JSONObject delta = choices.getJSONObject(0).optJSONObject("delta");
                            if (delta == null) continue;
                            String reasoning = delta.optString("reasoning_content", "");
                            String content = delta.optString("content", "");
                            if (reasoning.length() > 0) {
                                emit("onReason", quote(id), quote(reasoning));
                            }
                            if (content.length() > 0) buf.append(content);
                        } catch (Throwable ignored) {
                        }
                        long now = System.currentTimeMillis();
                        if (buf.length() > 0 && now - last > 45) {
                            emit("onDelta", quote(id), quote(buf.toString()));
                            buf.setLength(0);
                            last = now;
                        }
                    }
                    br.close();
                    if (buf.length() > 0) {
                        emit("onDelta", quote(id), quote(buf.toString()));
                    }
                    emit("onDone", quote(id));
                } catch (Throwable t) {
                    if (id != null) {
                        emit("onError", quote(id), quote(friendly(String.valueOf(t.getMessage()))));
                    }
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    private String friendly(String raw) {
        String m = raw == null ? "" : raw;
        if (m.contains("timed out") || m.contains("timeout")) return "连接超时，请检查网络后重试";
        if (m.contains("Unable to resolve host") || m.contains("Failed to connect")) return "网络不可用，请检查网络连接";
        if (m.contains("Prompt too long") || m.contains("PAYLOAD_TOO_LARGE") || m.contains("413")) return "这段话太长了，删减一些再发";
        java.util.regex.Matcher rt = java.util.regex.Pattern.compile("Retry after (\\d+)").matcher(m);
        if (rt.find()) return "免费额度限速：每 45 秒可提问 1 次，请等 " + rt.group(1) + " 秒后点重试";
        if (m.contains("Incorrect API key") || m.contains("invalid api key") || m.contains("Unauthorized")) return "API Key 无效或已过期，请在「⚡ 切换模型」里重新填写";
        if (m.contains("Free limit reached") || m.contains("FREE_LIMIT")) return "免费额度限速：每 45 秒可提问 1 次，稍后点重试";
        if (m.contains("rate limit") || m.contains("429") || m.contains("Too Many")) return "免费额度被限速了，等几秒再发";
        if (m.length() > 160) return m.substring(0, 160);
        return m;
    }

    private static String readAll(InputStream in) {
        if (in == null) return "";
        try {
            BufferedReader br = new BufferedReader(new InputStreamReader(in, "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = br.readLine()) != null) sb.append(l);
            br.close();
            return sb.toString();
        } catch (Throwable t) {
            return "";
        }
    }

    /* ----------------------------- JS 回调 ----------------------------- */

    private void emit(String fn, String... args) {
        StringBuilder sb = new StringBuilder("window.__bridge&&window.__bridge.").append(fn).append("(");
        for (int i = 0; i < args.length; i++) {
            if (i > 0) sb.append(',');
            sb.append(args[i]);
        }
        sb.append(");");
        final String js = sb.toString();
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    web.evaluateJavascript(js, null);
                } catch (Throwable ignored) {
                }
            }
        });
    }

    private static String quote(String s) {
        if (s == null) return "\"\"";
        String q = JSONObject.quote(s);
        return q.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }
}

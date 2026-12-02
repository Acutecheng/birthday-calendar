package app.shengchen.calendar;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final String TAG = "ShengchenCalendar";
    private static final String ORIGIN = "https://calendar.shengchen.invalid";
    private static final String HOME = ORIGIN + "/index.html";
    private static final int OPEN_FILE = 1;
    private static final int SAVE_BACKUP = 2;
    private static final int NOTIFICATION_PERMISSION = 3;

    private static String assetMimeType(String path) {
        switch (path) {
            case "/index.html": return "text/html";
            case "/assets/styles.css": return "text/css";
            case "/js/vendor/lunar.js":
            case "/js/core.js":
            case "/js/app.js": return "application/javascript";
            default: return null;
        }
    }
    private WebView web;
    private ValueCallback<Uri[]> pendingPicker;
    private byte[] pendingBackup;
    private boolean requestingNotificationPermission;
    private volatile String calendarInsets = "[0,0,0,0]";

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ReminderScheduler.createChannel(this);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        startCalendar(false);
    }

    private void startCalendar(boolean softwareRendering) {
        try {
            web = new WebView(this);
            web.setBackgroundColor(Color.rgb(243, 238, 228));
            if (softwareRendering) web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
            configureCalendar(web);
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                float density = getResources().getDisplayMetrics().density;
                String next = "[" + Math.ceil(insets.getStableInsetTop() / density) + ","
                    + Math.ceil(insets.getStableInsetRight() / density) + ","
                    + Math.ceil(insets.getStableInsetBottom() / density) + ","
                    + Math.ceil(insets.getStableInsetLeft() / density) + "]";
                if (!next.equals(calendarInsets)) {
                    calendarInsets = next;
                    ((WebView) view).evaluateJavascript(
                        "window.dispatchEvent(new Event('shengchen-window-insets'))", null);
                }
                return insets;
            });
            setContentView(web);
            web.requestApplyInsets();
            web.loadUrl(HOME);
        } catch (RuntimeException | LinkageError error) {
            Log.e(TAG, "WebView startup failed", error);
            showStartupError("WV-INIT / " + error.getClass().getSimpleName());
        }
    }

    private void configureCalendar(WebView web) {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Read only files granted by the system picker.
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.e(TAG, "WebView renderer exited; crashed=" + detail.didCrash());
                if (MainActivity.this.web == view) showStartupError(detail.didCrash() ? "WV-RENDER" : "WV-STOPPED");
                return true;
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (MainActivity.this.web == view && request.isForMainFrame()) {
                    showStartupError("WV-LOAD / " + error.getErrorCode());
                }
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
                if (MainActivity.this.web == view && request.isForMainFrame()) {
                    showStartupError("WV-HTTP / " + error.getStatusCode());
                }
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                String mimeType = path == null ? null : assetMimeType(path);
                if (ORIGIN.equals(url.getScheme() + "://" + url.getEncodedAuthority())
                    && mimeType != null && "GET".equals(request.getMethod())) {
                    try {
                        return new WebResourceResponse(mimeType, "UTF-8", getAssets().open("web" + path));
                    } catch (IOException ignored) {
                        // A package with a missing asset gets an explicit error response.
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                if (pendingPicker != null) pendingPicker.onReceiveValue(null);
                pendingPicker = callback;
                boolean image = java.util.Arrays.asList(params.getAcceptTypes()).contains("image/*");
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(image ? "image/*" : "*/*");
                try {
                    startActivityForResult(picker, OPEN_FILE);
                } catch (ActivityNotFoundException exception) {
                    pendingPicker = null;
                    callback.onReceiveValue(null);
                    notifyUser("找不到系统文件选择器");
                }
                return true;
            }
        });
        web.addJavascriptInterface(new CalendarBridge(), "ShengchenAndroid");
    }

    private void showStartupError(String code) {
        WebView failedWeb = web;
        web = null;

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setFitsSystemWindows(true);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        panel.setPadding(padding, padding, padding, padding);
        TextView message = new TextView(this);
        message.setText("生辰日历暂时无法打开。请尝试使用兼容模式重试。\n\n错误代码：" + code);
        message.setTextSize(17);
        message.setTextIsSelectable(true);
        panel.addView(message);
        Button retry = new Button(this);
        retry.setText("使用兼容模式重试");
        retry.setOnClickListener(view -> startCalendar(true));
        panel.addView(retry);
        setContentView(panel);
        pendingPicker = null;
        if (failedWeb != null) {
            try {
                failedWeb.destroy();
            } catch (RuntimeException | LinkageError error) {
                Log.w(TAG, "WebView cleanup failed", error);
            }
        }
    }

    private final class CalendarBridge {
        @JavascriptInterface public String getWindowInsets() {
            return calendarInsets;
        }

        @JavascriptInterface public void saveBackup(String fileName, String json) {
            runOnUiThread(() -> chooseBackupDestination(fileName, json));
        }

        @JavascriptInterface public String getReminderSettings() {
            return ReminderScheduler.getSettings(getApplicationContext());
        }

        @JavascriptInterface public boolean setReminderSettings(boolean enabled, int days, boolean today) {
            boolean saved = ReminderScheduler.setSettings(getApplicationContext(), enabled, days, today);
            if (saved && enabled) runOnUiThread(() -> requestNotificationPermission());
            return saved;
        }

        @JavascriptInterface public boolean syncReminders(String json) {
            return ReminderScheduler.replaceSchedule(getApplicationContext(), json);
        }

        @JavascriptInterface public void openReminderNotificationSettings() {
            runOnUiThread(() -> {
                if (web == null || !HOME.equals(web.getUrl())) return;
                Intent settings = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                try {
                    startActivity(settings);
                } catch (ActivityNotFoundException exception) {
                    notifyUser("找不到系统通知设置");
                }
            });
        }
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && web != null && HOME.equals(web.getUrl())
            && !requestingNotificationPermission
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestingNotificationPermission = true;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        refreshReminderStatus();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == NOTIFICATION_PERMISSION) {
            requestingNotificationPermission = false;
            refreshReminderStatus();
        }
    }

    private void refreshReminderStatus() {
        ReminderReceiver.refresh(this);
        if (web != null && HOME.equals(web.getUrl())) {
            web.evaluateJavascript("window.dispatchEvent(new Event('shengchen-reminder-status'))", null);
        }
    }

    private void chooseBackupDestination(String fileName, String json) {
        if (web == null || pendingBackup != null || !HOME.equals(web.getUrl())) return;
        if (json == null || fileName == null || !fileName.matches("生辰日历备份-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.json")) return;
        pendingBackup = json.getBytes(StandardCharsets.UTF_8);
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json")
            .putExtra(Intent.EXTRA_TITLE, fileName);
        try {
            startActivityForResult(save, SAVE_BACKUP);
        } catch (ActivityNotFoundException exception) {
            pendingBackup = null;
            notifyUser("找不到系统文件保存界面");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri file = result == RESULT_OK && data != null ? data.getData() : null;
        if (file != null && !"content".equals(file.getScheme())) file = null;
        if (request == OPEN_FILE && pendingPicker != null) {
            ValueCallback<Uri[]> callback = pendingPicker;
            pendingPicker = null;
            callback.onReceiveValue(file == null ? null : new Uri[]{file});
        } else if (request == SAVE_BACKUP) {
            byte[] backup = pendingBackup;
            pendingBackup = null;
            if (file == null) return;
            if (backup == null) {
                notifyUser("请重新导出备份");
                return;
            }
            final Uri destination = file;
            new Thread(() -> writeBackup(destination, backup), "save-calendar-backup").start();
        }
    }

    private void writeBackup(Uri destination, byte[] backup) {
        try (OutputStream output = getContentResolver().openOutputStream(destination, "wt")) {
            if (output == null) throw new IOException("No output stream");
            output.write(backup);
        } catch (IOException | SecurityException exception) {
            runOnUiThread(() -> notifyUser("备份保存失败，请重试"));
            return;
        }
        runOnUiThread(() -> notifyUser("备份已导出"));
    }

    @Override public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("(function(){var c=document.getElementById('confirm-dialog');"
            + "if(c && c.open){c.close('cancel');return true;}"
            + "var d=document.getElementById('record-dialog');"
            + "if(!d || !d.open)return false;"
            + "var picker=document.getElementById('birth-picker');"
            + "if(picker && !picker.classList.contains('hidden')){document.getElementById('birth-picker-close').click();}"
            + "else{d.close();}return true;})()", handled -> {
                if (!"true".equals(handled)) super.onBackPressed();
            });
    }

    private void notifyUser(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}

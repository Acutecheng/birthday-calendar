package app.shengchen.calendar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class ReminderReceiver extends BroadcastReceiver {
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!ReminderScheduler.ACTION_REMINDER.equals(action) && !Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) && !Intent.ACTION_TIME_CHANGED.equals(action)
            && !Intent.ACTION_TIMEZONE_CHANGED.equals(action)) return;

        PendingResult result = goAsync();
        Context app = context.getApplicationContext();
        WORKER.execute(() -> {
            try {
                ReminderScheduler.reconcile(app);
            } finally {
                result.finish();
            }
        });
    }

    static void refresh(Context context) {
        Context app = context.getApplicationContext();
        WORKER.execute(() -> ReminderScheduler.reconcile(app));
    }
}

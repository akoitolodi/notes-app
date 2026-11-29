package com.philipjohn.aiclassnotes;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/**
 * Native 4x2 Home Screen Widget showing non-vault Next Class, GEC Modality,
 * Due Today count, Unread Canvas Announcements, and New Prof Files.
 */
public class BaiHomeWidgetProvider extends AppWidgetProvider {

    public static final String WIDGET_PREFS = "bai_widget_prefs";
    public static final String KEY_NEXT_TITLE = "next_class_title";
    public static final String KEY_NEXT_META = "next_class_meta";
    public static final String KEY_GEC_BADGE = "gec_badge";
    public static final String KEY_DUE_COUNT = "due_count";
    public static final String KEY_ANN_COUNT = "unread_ann_count";
    public static final String KEY_FILES_COUNT = "new_files_count";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void refreshAllWidgets(Context context) {
        if (context == null) return;
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            ComponentName cn = new ComponentName(context, BaiHomeWidgetProvider.class);
            int[] ids = mgr.getAppWidgetIds(cn);
            if (ids != null && ids.length > 0) {
                for (int id : ids) {
                    updateSingleWidget(context, mgr, id);
                }
            }
        } catch (Exception ignored) {
            // non-fatal
        }
    }

    static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences sp = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE);
        String nextTitle = sp.getString(KEY_NEXT_TITLE, "No classes left today");
        String nextMeta = sp.getString(KEY_NEXT_META, "Open Notes by Bai to review notes");
        String gecBadge = sp.getString(KEY_GEC_BADGE, "");
        int dueCount = sp.getInt(KEY_DUE_COUNT, 0);
        int annCount = sp.getInt(KEY_ANN_COUNT, 0);
        int filesCount = sp.getInt(KEY_FILES_COUNT, 0);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_bai_home);
        views.setTextViewText(R.id.widget_next_title, nextTitle);
        views.setTextViewText(R.id.widget_next_meta, nextMeta);
        views.setTextViewText(
            R.id.widget_gec_badge,
            (gecBadge != null && !gecBadge.isEmpty()) ? gecBadge : "Study Desk"
        );
        views.setTextViewText(R.id.widget_due_count, String.valueOf(Math.max(0, dueCount)));
        views.setTextViewText(R.id.widget_ann_count, String.valueOf(Math.max(0, annCount)));
        views.setTextViewText(R.id.widget_files_count, String.valueOf(Math.max(0, filesCount)));

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            context,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}

package br.com.globaldriver.background;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

final class LocationQueueDb extends SQLiteOpenHelper {
    private static final String DB_NAME = "global_driver_location_queue.db";
    private static final int DB_VERSION = 1;
    private static final String SAMPLES = "samples";
    private static final String LOGOUTS = "logout_events";

    static final class Batch {
        final JSONArray items = new JSONArray();
        final List<String> ids = new ArrayList<>();
    }

    LocationQueueDb(Context context) {
        super(context.getApplicationContext(), DB_NAME, null, DB_VERSION);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE " + SAMPLES + " (sample_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL)");
        db.execSQL("CREATE INDEX samples_session_created ON " + SAMPLES + " (session_id, created_at)");
        db.execSQL("CREATE TABLE " + LOGOUTS + " (event_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL)");
        db.execSQL("CREATE INDEX logout_session_created ON " + LOGOUTS + " (session_id, created_at)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Keep queued telemetry during future schema upgrades; migrations belong here.
    }

    void enqueueSample(JSONObject sample) {
        insert(SAMPLES, "sample_id", sample.optString("sample_id"), sample);
    }

    void enqueueLogout(JSONObject event) {
        insert(LOGOUTS, "event_id", event.optString("event_id"), event);
    }

    private synchronized void insert(String table, String idColumn, String id, JSONObject payload) {
        if (id == null || id.isEmpty()) return;
        ContentValues values = new ContentValues();
        values.put(idColumn, id);
        values.put("session_id", payload.optString("session_id"));
        values.put("payload", payload.toString());
        values.put("created_at", payload.optString("captured_at", payload.optString("occurred_at")));
        getWritableDatabase().insertWithOnConflict(table, null, values, SQLiteDatabase.CONFLICT_IGNORE);
    }

    synchronized Batch getSamples(String sessionId, int limit) {
        return getBatch(SAMPLES, "sample_id", sessionId, limit);
    }

    synchronized Batch getLogouts(String sessionId, int limit) {
        return getBatch(LOGOUTS, "event_id", sessionId, limit);
    }

    private Batch getBatch(String table, String idColumn, String sessionId, int limit) {
        Batch result = new Batch();
        if (sessionId == null || sessionId.isEmpty()) return result;
        try (Cursor cursor = getReadableDatabase().query(table, new String[]{idColumn, "payload"},
                "session_id=?", new String[]{sessionId}, null, null, "created_at ASC", String.valueOf(limit))) {
            while (cursor.moveToNext()) {
                String id = cursor.getString(0);
                try {
                    result.items.put(new JSONObject(cursor.getString(1)));
                    result.ids.add(id);
                } catch (JSONException ignored) {
                    // Corrupt rows are retained for inspection rather than silently discarded.
                }
            }
        }
        return result;
    }

    synchronized void acknowledgeSamples(List<String> ids) {
        deleteByIds(SAMPLES, "sample_id", ids);
    }

    synchronized void acknowledgeLogouts(List<String> ids) {
        deleteByIds(LOGOUTS, "event_id", ids);
    }

    private void deleteByIds(String table, String column, List<String> ids) {
        if (ids == null || ids.isEmpty()) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (String id : ids) db.delete(table, column + "=?", new String[]{id});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized int pendingSamples() {
        return count(SAMPLES) + count(LOGOUTS);
    }

    synchronized int pendingLogouts() {
        return count(LOGOUTS);
    }

    private int count(String table) {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM " + table, null)) {
            return cursor.moveToFirst() ? cursor.getInt(0) : 0;
        }
    }
}

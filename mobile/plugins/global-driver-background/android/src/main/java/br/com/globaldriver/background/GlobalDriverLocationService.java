package br.com.globaldriver.background;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class GlobalDriverLocationService extends Service {
    private static final String TAG = "GlobalDriverLocation";
    private static final String CHANNEL_ID = "global_driver_location_tracking";
    private static final int NOTIFICATION_ID = 48120;
    private static final long LOCATION_INTERVAL_MS = 15000L;
    private static final long SYNC_INTERVAL_MS = 30000L;
    private static final int BATCH_LIMIT = 100;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService networkExecutor = Executors.newSingleThreadExecutor();
    private final Object syncLock = new Object();
    private volatile boolean syncInProgress = false;
    private boolean periodicSyncScheduled = false;
    private LocationState state;
    private LocationQueueDb queue;
    private FusedLocationProviderClient fusedClient;
    private LocationCallback locationCallback;

    private final Runnable periodicSync = new Runnable() {
        @Override public void run() {
            syncPending();
            handler.postDelayed(this, SYNC_INTERVAL_MS);
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        state = new LocationState(this);
        queue = new LocationQueueDb(this);
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        createNotificationChannel();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? "start" : intent.getAction();
        if ("stop".equals(action)) {
            Log.w(TAG, "Ignorando stop não confirmado; a sessão precisa ser encerrada pelo servidor");
            return START_STICKY;
        }

        try {
            enterForeground();
            if (hasAnyLocationPermission() && state.isActive()) startLocationUpdates();
            else if (state.isActive() && !hasAnyLocationPermission()) {
                Log.w(TAG, "Serviço iniciado sem permissão de localização");
                state.setActive(false);
            }
            if (state.isStopRequestedByServer()) stopLocationUpdates();
            if (state.isStopRequestedByServer() && queue.pendingSamples() == 0) {
                finishAfterServerStop();
                return START_NOT_STICKY;
            }
            if (!"manifests".equals(action)) syncPending();
            if (!state.isActive() && !state.isStopRequestedByServer() && queue.pendingSamples() == 0) {
                stopForegroundCompat();
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            if (!periodicSyncScheduled) {
                periodicSyncScheduled = true;
                handler.postDelayed(periodicSync, SYNC_INTERVAL_MS);
            }
        } catch (RuntimeException error) {
            Log.e(TAG, "Não foi possível iniciar o serviço de localização", error);
            state.setActive(false);
            stopForegroundCompat();
            stopSelf(startId);
        }
        return START_STICKY;
    }

    private void enterForeground() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private Notification buildNotification() {
        JSONObject config = state.config();
        JSONArray ids = config.optJSONArray("manifestIds");
        int count = ids == null ? 0 : ids.length();
        String text = count == 1
                ? "Localização ativa para 1 manifesto"
                : "Localização ativa para " + count + " manifestos";
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Rastreamento operacional ativo")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Rastreamento operacional", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Aviso persistente enquanto a localização operacional está ativa.");
        channel.setShowBadge(false);
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.createNotificationChannel(channel);
    }

    private boolean hasAnyLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void startLocationUpdates() {
        if (!hasAnyLocationPermission() || locationCallback != null) return;
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, LOCATION_INTERVAL_MS)
                .setMinUpdateIntervalMillis(5000L)
                .setWaitForAccurateLocation(false)
                .build();
        locationCallback = new LocationCallback() {
            @Override public void onLocationResult(LocationResult result) {
                if (result == null) return;
                for (Location location : result.getLocations()) persistLocation(location);
            }
        };
        try {
            fusedClient.requestLocationUpdates(request, locationCallback, Looper.getMainLooper());
        } catch (SecurityException error) {
            Log.w(TAG, "Permissão de localização revogada", error);
            locationCallback = null;
            state.setActive(false);
        }
    }

    private void persistLocation(Location location) {
        if (location == null) return;
        double latitude = location.getLatitude();
        double longitude = location.getLongitude();
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude)
                || latitude < -90d || latitude > 90d || longitude < -180d || longitude > 180d
                || (latitude == 0d && longitude == 0d)) return;

        if (!location.hasAccuracy() || !Float.isFinite(location.getAccuracy())
                || location.getAccuracy() < 0f || location.getAccuracy() > 5000f) return;
        JSONObject config = state.config();
        String sessionId = config.optString("sessionId", "");
        if (sessionId.isEmpty()) return;
        JSONObject sample = new JSONObject();
        try {
            sample.put("sample_id", UUID.randomUUID().toString());
            sample.put("session_id", sessionId);
            sample.put("device_id", config.optString("deviceId", ""));
            sample.put("user_id", config.optString("userId", ""));
            sample.put("manifest_ids", config.optJSONArray("manifestIds") == null ? new JSONArray() : config.optJSONArray("manifestIds"));
            sample.put("latitude", latitude);
            sample.put("longitude", longitude);
            if (location.hasAccuracy() && Float.isFinite(location.getAccuracy()) && location.getAccuracy() >= 0f) {
                sample.put("accuracy_m", location.getAccuracy());
            }
            if (location.hasSpeed() && Float.isFinite(location.getSpeed()) && location.getSpeed() >= 0f) {
                sample.put("speed_mps", location.getSpeed());
            }
            if (location.hasBearing() && Float.isFinite(location.getBearing())) sample.put("heading_deg", location.getBearing());
            SimpleDateFormat timestamp = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            timestamp.setTimeZone(TimeZone.getTimeZone("UTC"));
            sample.put("captured_at", timestamp.format(new Date(location.getTime())));
            queue.enqueueSample(sample);
            syncPending();
        } catch (JSONException error) {
            Log.e(TAG, "Amostra não pôde ser serializada", error);
        }
    }

    private void syncPending() {
        synchronized (syncLock) {
            if (syncInProgress || (!state.isActive() && queue.pendingSamples() == 0)) return;
            syncInProgress = true;
        }
        networkExecutor.execute(() -> {
            boolean shouldStop = false;
            try {
                JSONObject config = state.config();
                String sessionId = config.optString("sessionId", "");
                String deviceId = config.optString("deviceId", "");
                String token = state.token();
                String url = config.optString("ingestUrl", "");
                String apiKey = config.optString("apiKey", "");
                if (sessionId.isEmpty() || deviceId.isEmpty() || token == null || token.isEmpty() || url.isEmpty() || apiKey.isEmpty()) return;

                LocationQueueDb.Batch samples = queue.getSamples(sessionId, BATCH_LIMIT);
                if (samples.items.length() > 0) {
                    JSONObject body = new JSONObject();
                    body.put("device_id", deviceId);
                    body.put("samples", samples.items);
                    JSONObject response = postBatch(url, apiKey, token, body);
                    List<String> sampleAcks = acknowledgedIds(response,
                            new String[]{"acknowledged_sample_ids"}, samples.ids);
                    queue.acknowledgeSamples(sampleAcks);
                    shouldStop = response.optBoolean("stop_tracking", false);
                }

                LocationQueueDb.Batch logouts = queue.getLogouts(sessionId, BATCH_LIMIT);
                for (int i = 0; i < logouts.items.length(); i++) {
                    JSONObject event = logouts.items.optJSONObject(i);
                    if (event == null) continue;
                    JSONObject logoutBody = new JSONObject();
                    logoutBody.put("action", "logout");
                    logoutBody.put("event_id", event.optString("event_id"));
                    logoutBody.put("session_id", sessionId);
                    logoutBody.put("device_id", deviceId);
                    logoutBody.put("occurred_at", event.optString("occurred_at"));
                    JSONObject response = postBatch(url, apiKey, token, logoutBody);
                    if (response.optBoolean("logout_recorded", false) || response.optBoolean("ignored", false)) {
                        List<String> ack = new ArrayList<>();
                        ack.add(event.optString("event_id"));
                        queue.acknowledgeLogouts(ack);
                    }
                    shouldStop = shouldStop || response.optBoolean("stop_tracking", false);
                }
                if (shouldStop) handler.post(() -> stopTracking(true));
            } catch (Exception error) {
                Log.w(TAG, "Sincronização falhou; itens permanecem na fila até confirmação", error);
            } finally {
                synchronized (syncLock) { syncInProgress = false; }
                if (shouldStop) handler.post(this::acceptServerStop);
                else if (state.isStopRequestedByServer() && queue.pendingSamples() == 0) handler.post(this::finishAfterServerStop);
                else if (!state.isActive() && !state.isStopRequestedByServer() && queue.pendingSamples() == 0) handler.post(this::finishInactiveDrain);
            }
        });
    }

    private JSONObject postBatch(String endpoint, String apiKey, String token, JSONObject body) throws Exception {
        URL url = new URL(endpoint);
        if (!"https".equalsIgnoreCase(url.getProtocol())) throw new IllegalArgumentException("Endpoint de ingestão deve usar HTTPS");
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(20000);
        connection.setDoOutput(true);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("apikey", apiKey);
        connection.setRequestProperty("Authorization", "Bearer " + token);
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        connection.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }

        int status = connection.getResponseCode();
        InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        String responseText = readFully(stream);
        connection.disconnect();
        if (status < 200 || status >= 300) throw new IllegalStateException("Ingestão HTTP " + status);
        if (responseText.trim().isEmpty()) return new JSONObject();
        try {
            return new JSONObject(responseText);
        } catch (JSONException error) {
            throw new IllegalStateException("Resposta de ingestão não é JSON válido", error);
        }
    }

    private String readFully(InputStream stream) throws Exception {
        if (stream == null) return "";
        StringBuilder result = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) result.append(line);
        }
        return result.toString();
    }

    private List<String> acknowledgedIds(JSONObject response, String[] keys, List<String> sentIds) {
        Set<String> sent = new HashSet<>(sentIds);
        Set<String> acknowledged = new HashSet<>();
        for (String key : keys) {
            JSONArray values = response.optJSONArray(key);
            if (values == null) continue;
            for (int i = 0; i < values.length(); i++) {
                Object value = values.opt(i);
                String id = value instanceof JSONObject
                        ? ((JSONObject) value).optString("sample_id", ((JSONObject) value).optString("event_id", ((JSONObject) value).optString("id", "")))
                        : String.valueOf(value);
                if (sent.contains(id)) acknowledged.add(id);
            }
        }
        return new ArrayList<>(acknowledged);
    }

    private void acceptServerStop() {
        state.setActive(false);
        state.setStopRequestedByServer(true);
        stopLocationUpdates();
        if (queue.pendingSamples() == 0) finishAfterServerStop();
    }

    private void finishAfterServerStop() {
        if (!state.isStopRequestedByServer() || queue.pendingSamples() != 0) return;
        handler.removeCallbacks(periodicSync);
        periodicSyncScheduled = false;
        state.clearAfterStop();
        stopForegroundCompat();
        stopSelf();
    }

    private void finishInactiveDrain() {
        if (state.isActive() || state.isStopRequestedByServer() || queue.pendingSamples() != 0) return;
        handler.removeCallbacks(periodicSync);
        periodicSyncScheduled = false;
        stopForegroundCompat();
        stopSelf();
    }

    private void stopLocationUpdates() {
        if (locationCallback != null) {
            try { fusedClient.removeLocationUpdates(locationCallback); } catch (Exception ignored) { }
            locationCallback = null;
        }
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
    }

    @Override public void onDestroy() {
        handler.removeCallbacks(periodicSync);
        periodicSyncScheduled = false;
        if (locationCallback != null && fusedClient != null) {
            try { fusedClient.removeLocationUpdates(locationCallback); } catch (Exception ignored) { }
        }
        networkExecutor.shutdown();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    static Intent serviceIntent(Context context, String action) {
        Intent intent = new Intent(context, GlobalDriverLocationService.class);
        if (action != null) intent.setAction(action);
        return intent;
    }
}

package br.com.globaldriver.background;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.UUID;

@CapacitorPlugin(
        name = "GlobalDriverBackgroundLocation",
        permissions = {
                @Permission(alias = "location", strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }),
                @Permission(alias = "backgroundLocation", strings = {
                        Manifest.permission.ACCESS_BACKGROUND_LOCATION
                })
        }
)
public final class GlobalDriverBackgroundLocationPlugin extends Plugin {
    private LocationState state;
    private LocationQueueDb queue;

    @Override public void load() {
        state = new LocationState(getContext());
        queue = new LocationQueueDb(getContext());
        if (state.isStopRequestedByServer() || queue.pendingSamples() > 0) {
            try {
                ContextCompat.startForegroundService(getContext(), GlobalDriverLocationService.serviceIntent(getContext(), "drain"));
            } catch (RuntimeException ignored) {
                // A próxima abertura em primeiro plano tentará drenar a fila novamente.
            }
        }
    }

    @PluginMethod public void requestPermissions(PluginCall call) {
        if (hasForegroundPermission()) {
            requestBackgroundPermissionOrResolve(call);
        } else {
            requestPermissionForAlias("location", call, "foregroundPermissionResult");
        }
    }

    @PermissionCallback private void foregroundPermissionResult(PluginCall call) {
        if (hasForegroundPermission()) requestBackgroundPermissionOrResolve(call);
        else resolvePermissions(call);
    }

    @PermissionCallback private void backgroundPermissionResult(PluginCall call) {
        resolvePermissions(call);
    }

    private void requestBackgroundPermissionOrResolve(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            resolvePermissions(call);
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                == PackageManager.PERMISSION_GRANTED) {
            resolvePermissions(call);
            return;
        }
        requestPermissionForAlias("backgroundLocation", call, "backgroundPermissionResult");
    }

    private boolean hasForegroundPermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void resolvePermissions(PluginCall call) {
        boolean foreground = hasForegroundPermission();
        boolean background = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        JSObject result = new JSObject();
        result.put("foreground", foreground);
        result.put("background", foreground && background);
        call.resolve(result);
    }

    @PluginMethod public void start(PluginCall call) {
        try {
            if (!hasForegroundPermission()) throw new IllegalStateException("Permissão de localização em primeiro plano não concedida");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                    != PackageManager.PERMISSION_GRANTED) {
                throw new IllegalStateException("Permissão de localização em segundo plano não concedida");
            }
            String sessionId = requiredString(call, "sessionId");
            String trackingToken = requiredString(call, "trackingToken");
            String deviceId = requiredString(call, "deviceId");
            String userId = requiredString(call, "userId");
            String ingestUrl = requiredString(call, "ingestUrl");
            String apiKey = requiredString(call, "apiKey");
            if (!ingestUrl.startsWith("https://")) throw new IllegalArgumentException("ingestUrl deve usar HTTPS");
            JSONObject previous = state.config();
            if (!sessionId.equals(previous.optString("sessionId", "")) && queue.pendingSamples() > 0) {
                throw new IllegalStateException("A fila GPS da operação anterior precisa ser sincronizada antes de iniciar outra sessão");
            }

            JSONObject config = new JSONObject();
            config.put("sessionId", sessionId);
            config.put("deviceId", deviceId);
            config.put("userId", userId);
            config.put("manifestIds", normalizedIds(call.getArray("manifestIds")));
            config.put("ingestUrl", ingestUrl);
            config.put("apiKey", apiKey);
            state.save(config, trackingToken);

            Intent intent = GlobalDriverLocationService.serviceIntent(getContext(), "start");
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve();
        } catch (Exception error) {
            state.setActive(false);
            call.reject(error.getMessage() == null ? "Não foi possível iniciar o rastreamento" : error.getMessage(), error);
        }
    }

    @PluginMethod public void updateManifests(PluginCall call) {
        try {
            JSONArray ids = normalizedIds(call.getArray("manifestIds"));
            state.updateManifests(ids);
            if (state.isActive()) {
                Intent intent = GlobalDriverLocationService.serviceIntent(getContext(), "manifests");
                ContextCompat.startForegroundService(getContext(), intent);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Não foi possível atualizar manifestIds", error);
        }
    }

    @PluginMethod public void recordLogout(PluginCall call) {
        try {
            String sessionId = requiredString(call, "sessionId");
            String deviceId = requiredString(call, "deviceId");
            String occurredAt = requiredString(call, "occurredAt");
            JSONObject config = state.config();
            if (!sessionId.equals(config.optString("sessionId", "")) || !deviceId.equals(config.optString("deviceId", ""))) {
                throw new IllegalArgumentException("O logout precisa corresponder à sessão GPS persistida");
            }
            JSONObject event = new JSONObject();
            event.put("event_id", UUID.randomUUID().toString());
            event.put("session_id", sessionId);
            event.put("device_id", deviceId);
            event.put("user_id", config.optString("userId", ""));
            event.put("occurred_at", occurredAt);
            queue.enqueueLogout(event);
            if (state.isActive()) {
                Intent intent = GlobalDriverLocationService.serviceIntent(getContext(), "sync");
                ContextCompat.startForegroundService(getContext(), intent);
            }
            JSObject result = new JSObject();
            result.put("queued", true);
            result.put("eventId", event.optString("event_id"));
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "Não foi possível enfileirar o logout" : error.getMessage(), error);
        }
    }

    @PluginMethod public void getStatus(PluginCall call) {
        JSONObject config = state.config();
        JSObject result = new JSObject();
        result.put("active", state.isActive());
        result.put("sessionId", nullable(config, "sessionId"));
        result.put("deviceId", nullable(config, "deviceId"));
        result.put("userId", nullable(config, "userId"));
        result.put("manifestIds", config.optJSONArray("manifestIds") == null ? new JSArray() : config.optJSONArray("manifestIds"));
        result.put("pendingSamples", queue.pendingSamples());
        call.resolve(result);
    }

    @PluginMethod public void stop(PluginCall call) {
        if (!Boolean.TRUE.equals(call.getBoolean("serverConfirmed", false))) {
            call.reject("O servidor precisa confirmar que não há manifesto operacional ativo antes de parar o rastreamento", "server_confirmation_required");
            return;
        }
        try {
            state.setActive(false);
            state.setStopRequestedByServer(true);
            Intent intent = GlobalDriverLocationService.serviceIntent(getContext(), "drain");
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("A fila offline não pôde ser iniciada para sincronização", error);
        }
    }

    private String requiredString(PluginCall call, String key) {
        String value = call.getString(key);
        if (value == null || value.trim().isEmpty()) throw new IllegalArgumentException(key + " é obrigatório");
        return value.trim();
    }

    private JSONArray normalizedIds(JSArray input) throws JSONException {
        JSONArray result = new JSONArray();
        if (input == null) return result;
        java.util.LinkedHashSet<String> unique = new java.util.LinkedHashSet<>();
        for (int index = 0; index < input.length(); index++) {
            String value = input.optString(index, "").trim();
            if (!value.isEmpty()) unique.add(value);
        }
        for (String value : unique) result.put(value);
        return result;
    }

    private Object nullable(JSONObject object, String key) {
        String value = object.optString(key, "");
        return value.isEmpty() ? JSONObject.NULL : value;
    }
}
